//! Ink: strokes written by hand, kept as points (the data of src/ui/ink.js). In files of other
//! programs they are freeform lines; ink of other programs (InkML parts) is read into strokes.

use crate::model::{CustomGeom, El, Line};
use crate::util::{self, attr, attr_f, descendant, fmt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// How much of the page shows through a highlighter (as src/ui/ink.js draws it).
const HIGHLIGHT_OPACITY: f64 = 0.45;
/// How dark a pencil line is in files that keep it as a line (src/ui/ink.js draws it grainy).
const PENCIL_OPACITY: f64 = 0.8;

/// The strokes in their own units and the box they cover; the box is stretched over the element.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Ink {
    /// x0, y0, x1, y1.
    #[serde(rename = "box")]
    pub area: [f64; 4],
    pub strokes: Vec<Stroke>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Stroke {
    /// "pen", "pencil" (drawn lighter, as src/ui/ink.js does) or "highlighter".
    pub tool: String,
    pub color: String,
    pub width: f64,
    pub points: Vec<Point>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Point {
    pub x: f64,
    pub y: f64,
    /// The pen's pressure (0 to 1), when it had one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub p: Option<f64>,
}

impl Stroke {
    /// The width as drawn: the mean over the pressures.
    fn drawn_width(&self) -> f64 {
        let list: Vec<f64> = self.points.iter().filter_map(|p| p.p).collect();
        if list.is_empty() || self.tool == "highlighter" {
            return self.width;
        }
        self.width * (0.4 + list.iter().sum::<f64>() / list.len() as f64)
    }
}

/// The strokes of an element as freeform lines in page coordinates.
pub fn shapes(el: &El) -> Vec<El> {
    let Some(ink) = &el.ink else { return Vec::new() };
    let [x0, y0, x1, y1] = ink.area;
    let (kx, ky) = (el.w / (x1 - x0).max(0.01), el.h / (y1 - y0).max(0.01));
    let mut out = Vec::new();
    for (i, s) in ink.strokes.iter().enumerate() {
        let mut pts: Vec<(f64, f64)> = s.points.iter().map(|p| (el.x + (p.x - x0) * kx, el.y + (p.y - y0) * ky)).collect();
        match pts.len() {
            0 => continue,
            // A dot: a very short line.
            1 => pts.push((pts[0].0 + 0.1, pts[0].1)),
            _ => {}
        }
        let (mut a, mut b, mut c, mut d) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for p in &pts {
            (a, b, c, d) = (a.min(p.0), b.min(p.1), c.max(p.0), d.max(p.1));
        }
        let (w, h) = ((c - a).max(0.1), (d - b).max(0.1));
        let mut path = format!("M{} {}", fmt(pts[0].0 - a), fmt(pts[0].1 - b));
        // Through the middles of the points, as on the screen.
        for k in 1..pts.len().saturating_sub(1) {
            let m = ((pts[k].0 + pts[k + 1].0) / 2.0, (pts[k].1 + pts[k + 1].1) / 2.0);
            path.push_str(&format!(" Q{} {} {} {}", fmt(pts[k].0 - a), fmt(pts[k].1 - b), fmt(m.0 - a), fmt(m.1 - b)));
        }
        let last = pts[pts.len() - 1];
        path.push_str(&format!(" L{} {}", fmt(last.0 - a), fmt(last.1 - b)));
        out.push(El {
            id: format!("{}-{}", el.id, i + 1),
            name: format!("Ink {}", i + 1),
            x: a,
            y: b,
            w,
            h,
            shape: Some("rect".into()),
            custom: Some(CustomGeom { w, h, path }),
            line: Some(Line { color: s.color.clone(), width: s.drawn_width() * ((kx + ky) / 2.0), alpha: match s.tool.as_str() {
                    "highlighter" => HIGHLIGHT_OPACITY,
                    "pencil" => PENCIL_OPACITY,
                    _ => 1.0,
                }, ..Default::default() }),
            ..Default::default()
        });
    }
    out
}

/// The ink element a group of freeform lines stands for: `was` is the box it had when it was written.
/// (Another program may have moved or resized the group since.)
pub fn restore(group: &El, ink: Ink, was: [f64; 4]) -> El {
    let old = El { x: was[0], y: was[1], w: was[2], h: was[3], ink: Some(ink.clone()), ..Default::default() };
    let (mut ax, mut ay, mut bx, mut by) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for s in shapes(&old) {
        (ax, ay, bx, by) = (ax.min(s.x), ay.min(s.y), bx.max(s.x + s.w), by.max(s.y + s.h));
    }
    let mut f = was;
    if bx > ax {
        let near = |a: f64, b: f64| (a - b).abs() < 0.5;
        if !(near(group.x, ax) && near(group.y, ay) && near(group.w, bx - ax) && near(group.h, by - ay)) {
            let (kx, ky) = (group.w / (bx - ax).max(0.01), group.h / (by - ay).max(0.01));
            f = [group.x - (ax - was[0]) * kx, group.y - (ay - was[1]) * ky, was[2] * kx, was[3] * ky].map(util::round2);
        }
    }
    El { id: group.id.clone(), name: group.name.clone(), alt: group.alt.clone(), link: group.link.clone(), locked: group.locked, anim: group.anim.clone(), ink: Some(ink), ..El::new("ink", f[0], f[1], f[2], f[3]) }
}

/// A channel's way of writing its values: as they are, as differences, or as differences of differences.
#[derive(Clone, Copy, Default)]
struct Channel {
    mode: u8,
    value: f64,
    speed: f64,
}

impl Channel {
    fn next(&mut self, prefix: Option<char>, v: f64) -> f64 {
        match prefix {
            Some('!') => self.mode = 0,
            Some('\'') => self.mode = 1,
            Some('"') => self.mode = 2,
            _ => {}
        }
        match self.mode {
            0 => {
                self.speed = v - self.value;
                self.value = v;
            }
            1 => {
                self.speed = v;
                self.value += v;
            }
            _ => {
                self.speed += v;
                self.value += self.speed;
            }
        }
        self.value
    }
}

/// The points of a trace: the values of each point.
fn trace_points(text: &str) -> Vec<Vec<f64>> {
    let mut channels: Vec<Channel> = Vec::new();
    let mut out = Vec::new();
    for part in text.split(',') {
        let mut values = Vec::new();
        let mut chars = part.chars().peekable();
        while let Some(&c) = chars.peek() {
            if c.is_whitespace() {
                chars.next();
                continue;
            }
            let prefix = matches!(c, '!' | '\'' | '"').then(|| chars.next()).flatten();
            let mut number = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_ascii_digit() || c == '.' || (number.is_empty() && matches!(c, '-' | '+')) {
                    number.push(c);
                    chars.next();
                } else {
                    break;
                }
            }
            let Ok(v) = number.parse::<f64>() else {
                // "*" (as before) or something unknown.
                if prefix.is_none() {
                    chars.next();
                }
                continue;
            };
            let i = values.len();
            if channels.len() <= i {
                channels.resize(i + 1, Channel::default());
            }
            values.push(channels[i].next(prefix, v));
        }
        if values.len() >= 2 {
            out.push(values);
        }
    }
    out
}

/// Ink of another program (an InkML part), for a frame of w × h points.
pub fn from_inkml(xml: &str, w: f64, h: f64) -> Option<Ink> {
    let doc = util::parse_xml(xml).ok()?;
    let root = doc.root_element();
    // Where pressure is among the channels, and its greatest value.
    let channels: Vec<(String, f64)> = descendant(root, "traceFormat").map(|f| f.children().filter(|n| n.tag_name().name() == "channel").map(|n| (attr(n, "name").unwrap_or("").to_string(), attr_f(n, "max").unwrap_or(32767.0))).collect()).unwrap_or_default();
    let force = channels.iter().position(|c| c.0 == "F");
    struct Brush {
        color: String,
        width: f64,
        marker: bool,
    }
    let mut brushes: HashMap<String, Brush> = HashMap::new();
    for b in root.descendants().filter(|n| n.tag_name().name() == "brush") {
        let id = b.attributes().find(|a| a.name() == "id").map(|a| a.value().to_string()).unwrap_or_default();
        let mut brush = Brush { color: "#000000".into(), width: 1.0, marker: false };
        for p in b.children().filter(|n| n.tag_name().name() == "brushProperty") {
            let v = attr(p, "value").unwrap_or("");
            match attr(p, "name") {
                Some("color") => brush.color = Some(util::norm_color(v)).filter(|c| !c.is_empty()).unwrap_or_else(|| "#000000".into()),
                Some("width") => {
                    let n: f64 = v.parse().unwrap_or(0.035);
                    brush.width = match attr(p, "units") {
                        Some("mm") => n * 72.0 / 25.4,
                        Some("in") => n * 72.0,
                        Some("himetric") => n * 72.0 / 2540.0,
                        _ => n * 72.0 / 2.54,
                    };
                }
                Some("transparency") => brush.marker |= v.parse::<f64>().is_ok_and(|n| n > 0.0),
                Some("rasterOp") => brush.marker |= v == "maskPen",
                _ => {}
            }
        }
        brushes.insert(id, brush);
    }
    let mut strokes = Vec::new();
    for t in root.descendants().filter(|n| n.tag_name().name() == "trace") {
        let pts = trace_points(t.text().unwrap_or(""));
        if pts.is_empty() {
            continue;
        }
        let brush = attr(t, "brushRef").and_then(|r| brushes.get(r.trim_start_matches('#')));
        let marker = brush.is_some_and(|b| b.marker);
        let points = pts
            .iter()
            .map(|v| Point { x: v[0], y: v[1], p: force.filter(|_| !marker).and_then(|f| v.get(f).map(|p| util::round2((p / channels[f].1.max(1.0)).clamp(0.0, 1.0)))) })
            .collect();
        strokes.push(Stroke { tool: if marker { "highlighter" } else { "pen" }.into(), color: brush.map_or("#000000".into(), |b| b.color.clone()), width: brush.map_or(1.0, |b| util::round2(b.width.max(0.25))), points });
    }
    // The traces stretched over the frame.
    let (mut a, mut b, mut c, mut d) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for p in strokes.iter().flat_map(|s| &s.points) {
        (a, b, c, d) = (a.min(p.x), b.min(p.y), c.max(p.x), d.max(p.y));
    }
    if strokes.is_empty() {
        return None;
    }
    let pad = strokes.iter().map(|s| s.width).fold(0.0, f64::max).min(w.min(h) / 2.0) / 2.0;
    let (kx, ky) = ((w - 2.0 * pad).max(0.1) / (c - a).max(1e-6), (h - 2.0 * pad).max(0.1) / (d - b).max(1e-6));
    let k = if c - a < 1e-6 { ky } else if d - b < 1e-6 { kx } else { 0.0 };
    let (kx, ky) = if k > 0.0 { (k, k) } else { (kx, ky) };
    for p in strokes.iter_mut().flat_map(|s| &mut s.points) {
        p.x = util::round2(pad + (p.x - a) * kx);
        p.y = util::round2(pad + (p.y - b) * ky);
    }
    Some(Ink { area: [0.0, 0.0, util::round2(w.max(0.1)), util::round2(h.max(0.1))], strokes })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traces_with_differences() {
        // Absolute, then first differences that stay in force, then second differences.
        assert_eq!(trace_points("10 20 5,'1'2'0,3 -4 0,\"1\"1\"0"), vec![vec![10.0, 20.0, 5.0], vec![11.0, 22.0, 5.0], vec![14.0, 18.0, 5.0], vec![18.0, 15.0, 5.0]]);
        let xml = r##"<inkml:ink xmlns:inkml="http://www.w3.org/2003/InkML"><inkml:definitions><inkml:context xml:id="ctx0"><inkml:inkSource xml:id="inkSrc0"><inkml:traceFormat><inkml:channel name="X" type="integer"/><inkml:channel name="Y" type="integer"/><inkml:channel name="F" type="integer" max="32767"/></inkml:traceFormat></inkml:inkSource></inkml:context><inkml:brush xml:id="br0"><inkml:brushProperty name="width" value="0.1" units="cm"/><inkml:brushProperty name="color" value="#E71224"/></inkml:brush></inkml:definitions><inkml:trace contextRef="#ctx0" brushRef="#br0">0 0 24575,'100'0'0,0 100 0</inkml:trace></inkml:ink>"##;
        let ink = from_inkml(xml, 72.0, 72.0).unwrap();
        assert_eq!(ink.strokes.len(), 1);
        let s = &ink.strokes[0];
        assert_eq!((s.color.as_str(), s.tool.as_str(), s.points.len()), ("#e71224", "pen", 3));
        assert!((s.width - 2.83).abs() < 0.01 && s.points[0].p == Some(0.75));
        assert!(s.points[1].x > 70.0 && s.points[1].y < 2.0 && s.points[2].y > 70.0, "{:?}", s.points);
        let el = El { id: "k".into(), x: 10.0, y: 20.0, w: 144.0, h: 72.0, ink: Some(ink), ..Default::default() };
        let list = shapes(&el);
        assert_eq!(list.len(), 1);
        assert!(list[0].x >= 10.0 && list[0].x + list[0].w <= 154.1 && list[0].w > 135.0);
    }

    #[test]
    fn pencil_strokes_keep_their_tool() {
        let ink = Ink { area: [0.0, 0.0, 40.0, 20.0], strokes: vec![Stroke { tool: "pencil".into(), color: "#333333".into(), width: 2.0, points: vec![Point { x: 0.0, y: 0.0, p: None }, Point { x: 40.0, y: 20.0, p: None }] }] };
        let el = El { id: "k".into(), x: 0.0, y: 0.0, w: 40.0, h: 20.0, ink: Some(ink.clone()), ..Default::default() };
        let list = shapes(&el);
        assert_eq!(list.len(), 1);
        assert!((list[0].line.as_ref().unwrap().alpha - PENCIL_OPACITY).abs() < 1e-9);
        let back: Ink = serde_json::from_value(serde_json::to_value(&ink).unwrap()).unwrap();
        assert_eq!(back.strokes[0].tool, "pencil");
    }
}
