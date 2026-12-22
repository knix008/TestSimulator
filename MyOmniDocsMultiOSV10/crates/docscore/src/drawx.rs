//! What an object placed in a document has beyond its plain look: the sides the text flows on, its
//! margins, what its place and size go by, its caption's place, its line (dashes, ends, arrow heads),
//! its fill (gradients, patterns, pictures), its shadow, its own geometry, and the data a format keeps
//! with it (a linked file, an embedded object, a form field, an equation's script).
//!
//! Such a drawn shape is an SVG drawing inside its box; src/editor/drawnlook.js writes the same one
//! (a GUI check compares the two), so the editor draws it again when something about it changes.

use crate::model::Shape;
use crate::util::html_escape;
use serde::{Deserialize, Serialize};
use serde_json::Value;

fn no(v: &bool) -> bool {
    !*v
}
fn zero(v: &f64) -> bool {
    *v == 0.0
}
fn none(v: &u32) -> bool {
    *v == 0
}

/// Lengths are points.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ObjX {
    /// "" (along its box), tight or through (along its outline).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub contour: String,
    /// The side the text flows on: "" (both), left, right, largest.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub side: String,
    /// The space around it: top, right, bottom, left (empty: the object's one distance).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub margins: Vec<f64>,
    /// The space inside it: top, right, bottom, left (a text box's text, a picture's frame).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pad: Vec<f64>,
    /// A square or top-and-bottom object: how far right of its column and down from its paragraph.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub at: Vec<f64>,
    /// Across it goes by its paragraph, not by the column.
    #[serde(skip_serializing_if = "no")]
    pub by_para: bool,
    /// Its right, centre … goes by the column (and not by the page's text).
    #[serde(skip_serializing_if = "no")]
    pub by_column: bool,
    /// A box without lines that only holds an object with its caption.
    #[serde(skip_serializing_if = "no")]
    pub frame: bool,
    /// Other objects may lie over it.
    #[serde(skip_serializing_if = "no")]
    pub overlap: bool,
    /// It may go past the text's area of the page.
    #[serde(skip_serializing_if = "no")]
    pub loose: bool,
    /// Its size cannot be changed with the mouse.
    #[serde(skip_serializing_if = "no")]
    pub keep_size: bool,
    /// It cannot be chosen and moved with the mouse.
    #[serde(skip_serializing_if = "no")]
    pub locked: bool,
    /// Treated as a letter: the line spacing counts its height too.
    #[serde(skip_serializing_if = "no")]
    pub line_spacing: bool,
    /// What its width and height are a share of: "" (points), paper, page, column, para.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub width_by: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub height_by: String,
    /// The width and height it had when it was put in (0 or none: not known).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub own: Vec<f64>,
    /// What its caption is numbered as: "" (the usual of its kind), none, picture, table, equation.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub number: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap: Option<CapX>,
    /// The soft edge's width.
    #[serde(skip_serializing_if = "zero")]
    pub soft: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<LineX>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<FillX>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cast: Option<CastX>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub geo: Option<GeoX>,
    /// Where a text box's text stands: "" (top), middle, bottom; and its direction: "", vertical, down.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub valign: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub direction: String,
    /// The picture is not in the document: the file it is read from.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub link: String,
    /// The document names a picture but does not have it: a box stands for it on the page, nothing in print.
    #[serde(skip_serializing_if = "no")]
    pub missing: bool,
    /// Where a click on it goes.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub href: String,
    /// The file as it was, when what is shown was made from it (a data address).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub file: String,
    /// An embedded object's data (a data address); where the data does not say them: the name of the file
    /// in it and of its kind; and whether an icon stands for it (embedded.rs).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ole: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ole_name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ole_prog: String,
    #[serde(skip_serializing_if = "no")]
    pub as_icon: bool,
    /// An equation as its format writes it, with its letter size (pt), colour, font and base line (%).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eq: Option<EqX>,
    /// A form field: its kind and what it says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form: Option<FormX>,
    /// In files without captions: the frame that held this object and its caption (objkeep.rs).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub framed: String,
    /// Decorative text: what it says and how.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub art: Option<ArtX>,
    /// A film: the picture stands for it on the page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video: Option<VideoX>,
    /// Its number in the file (connectors name the objects they join by it).
    #[serde(skip_serializing_if = "none")]
    pub id: u32,
}

/// A film.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VideoX {
    /// The file itself (a data address), where it is, or its address on the web.
    pub src: String,
    #[serde(skip_serializing_if = "no")]
    pub web: bool,
    /// The piece of a web page that shows it.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub code: String,
    /// The name it is saved under.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
}

/// A caption: on which side, how wide (left and right ones), how far, and where along the side.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CapX {
    /// "" (below), top, left, right.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub side: String,
    #[serde(skip_serializing_if = "zero")]
    pub width: f64,
    #[serde(skip_serializing_if = "zero")]
    pub gap: f64,
    /// As wide as the object with its margins.
    #[serde(skip_serializing_if = "no")]
    pub wide: bool,
    /// "" (top), middle, bottom.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub valign: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LineX {
    /// "" (solid), none, dash, dot, dashDot, dashDotDot, longDash, circle, double, thinThick, thickThin, triple.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// "" (round), flat, square.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub cap: String,
    /// What the line begins and ends with: "", arrow, spear, concave, diamond, circle, box; an open one: "-diamond".
    #[serde(skip_serializing_if = "String::is_empty")]
    pub head: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tail: String,
    /// Length × width of them, each small (0), medium (1) or large (2): 3 × length + width.
    #[serde(skip_serializing_if = "none")]
    pub head_size: u32,
    #[serde(skip_serializing_if = "none")]
    pub tail_size: u32,
    /// "" (on the edge), outer, inner.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub edge: String,
    /// How much shows through (%).
    #[serde(skip_serializing_if = "zero")]
    pub alpha: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FillX {
    /// "" (the colour), linear, radial, conical, square, picture, pattern.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// A gradient: its angle, centre (%), steps (0 or 255: smooth), the steps' middle (%), colours and where they stand (%).
    #[serde(skip_serializing_if = "zero")]
    pub angle: f64,
    #[serde(skip_serializing_if = "zero")]
    pub cx: f64,
    #[serde(skip_serializing_if = "zero")]
    pub cy: f64,
    #[serde(skip_serializing_if = "none")]
    pub steps: u32,
    #[serde(skip_serializing_if = "none")]
    pub middle: u32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub stops: Vec<f64>,
    /// A picture (a data address), its own size and how it lies: tile, tileTop, tileBottom, tileLeft,
    /// tileRight, fit, zoom, center, top, bottom, left, right, topLeft, topRight, bottomLeft, bottomRight.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub src: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub size: Vec<f64>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub mode: String,
    #[serde(skip_serializing_if = "zero")]
    pub brightness: f64,
    #[serde(skip_serializing_if = "zero")]
    pub contrast: f64,
    /// "", gray, black.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tone: String,
    /// A pattern over the colour (objx.rs PATTERNS) and its colour.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub pattern: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ink: String,
    /// How much shows through (%).
    #[serde(skip_serializing_if = "zero")]
    pub alpha: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CastX {
    /// 1 … 4 beside it, 5 … 8 lying, 9 … 12 in perspective, 13 smaller, 14 larger; each of the first
    /// three to the top left, top right, bottom left, bottom right.
    pub kind: u32,
    pub color: String,
    #[serde(skip_serializing_if = "zero")]
    pub dx: f64,
    #[serde(skip_serializing_if = "zero")]
    pub dy: f64,
    #[serde(skip_serializing_if = "zero")]
    pub alpha: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GeoX {
    /// rect, ellipse, line, link, arc, poly, curve.
    pub kind: String,
    /// The size its points are said in.
    #[serde(rename = "box", skip_serializing_if = "Vec::is_empty")]
    pub size: Vec<f64>,
    /// The outline (M, L, C and Z with absolute points), but of a rectangle and a whole ellipse.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub d: String,
    /// The points as the format says them: corners, ends, a centre and two axes …
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pts: Vec<[f64; 2]>,
    /// A curve's parts (1: round), a connector's point kinds.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub seg: Vec<u32>,
    /// How round a rectangle's corners are (% of its shorter side; 50: half circles).
    #[serde(skip_serializing_if = "none")]
    pub round: u32,
    /// An arc: "" (open), pie, chord. An ellipse's own properties, a connector's kind.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub arc: String,
    #[serde(skip_serializing_if = "none")]
    pub attr: u32,
    /// What a connector joins: the object at its start, the point there, and the same of its end.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ends: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EqX {
    pub script: String,
    #[serde(skip_serializing_if = "zero")]
    pub size: f64,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub font: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub version: String,
    #[serde(skip_serializing_if = "zero")]
    pub base: f64,
    /// It takes the whole line, not one letter's place.
    #[serde(skip_serializing_if = "no")]
    pub line: bool,
    /// The TeX made from the script: when the equation says another, the script is made again.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tex: String,
    /// The size of its box.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub own: Vec<f64>,
    /// Shown in its linear form (UnicodeMath), not built up.
    #[serde(skip_serializing_if = "no")]
    pub linear: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FormX {
    /// button, check, radio, combo, list (a list box), edit.
    pub kind: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    /// A button's or a box's words.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub label: String,
    /// What is typed or chosen.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(skip_serializing_if = "no")]
    pub on: bool,
    #[serde(skip_serializing_if = "no")]
    pub off: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub ink: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub paper: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<String>,
    /// A list box: more than one item can be chosen (`text` holds them a line each).
    #[serde(skip_serializing_if = "no")]
    pub multi: bool,
    /// The letters it is written in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub letters: Option<crate::model::Marks>,
    /// Everything else a form field says of itself: sets of properties by the names the binary format has for them.
    #[serde(skip_serializing_if = "Value::is_null")]
    pub more: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ArtX {
    pub text: String,
    pub font: String,
    #[serde(skip_serializing_if = "no")]
    pub bold: bool,
    #[serde(skip_serializing_if = "no")]
    pub italic: bool,
    /// The outline the letters fill (the format's name for it).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub shape: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub align: String,
    #[serde(skip_serializing_if = "zero")]
    pub line: f64,
    #[serde(skip_serializing_if = "zero")]
    pub spacing: f64,
}

impl ObjX {
    pub fn is_empty(&self) -> bool {
        *self == ObjX::default()
    }

    /// The CSS of its margins and of where it stands in its paragraph, over that of the plain placement.
    /// `room`: how much wider and higher than itself a turned one is, on each side.
    pub fn css(&self, w: f64, room: (f64, f64), wrap: &str, align: &str, dist: f64) -> String {
        let mut out = String::new();
        let m = |i: usize| if i % 2 == 0 { room.1 } else { room.0 } + if self.margins.len() == 4 { self.margins[i] } else if wrap == "square" && i == if align == "right" { 1 } else { 3 } { 0.0 } else { dist.max(0.0) };
        let (x, y) = if self.at.len() == 2 { (self.at[0], self.at[1]) } else { (0.0, 0.0) };
        if wrap == "square" && (self.margins.len() == 4 || self.at.len() == 2) {
            // (What it stands away from its side of the column belongs to its room.)
            let (l, r) = if align == "right" { (m(3), m(1) + x.max(0.0)) } else { (m(3) + x, m(1)) };
            out.push_str(&format!("margin:{}pt {}pt {}pt {}pt;", r2(m(0) + y), r2(r), r2(m(2)), r2(l)));
            if y > 0.0 {
                out.push_str(&format!("shape-outside:inset({}pt 0 0 0);", r2(y)));
            }
        }
        if wrap == "topBottom" && (self.margins.len() == 4 || self.at.len() == 2) {
            if y != 0.0 {
                let keep = if y > 0.0 { format!("shape-outside:inset({}pt 0 0 0);", r2(y)) } else { String::new() };
                // Alone on its lines, and the lines above it stay: it floats with the rest of the line as its room.
                let left = match align {
                    "center" => format!("calc((100% - {}pt) / 2)", r2(w)),
                    "right" => format!("calc(100% - {}pt)", r2(w)),
                    _ => format!("{}pt", r2(x)),
                };
                out.push_str(&format!("float:left;clear:both;margin:{}pt 0 {}pt {left};margin-right:calc(100% - {}pt - {left});{keep}", r2(m(0) + y), r2(m(2)), r2(w)));
            } else if align == "left" || align.is_empty() {
                out.push_str(&format!("margin:{}pt auto {}pt {}pt;", r2(m(0)), r2(m(2)), r2(x)));
            } else {
                out.push_str(&format!("margin:{}pt {} {}pt auto;", r2(m(0)), if align == "center" { "auto" } else { "0" }, r2(m(2))));
            }
        }
        if wrap == "inline" && self.margins.len() == 4 && self.margins.iter().any(|v| *v != 0.0) {
            out.push_str(&format!("margin:{}pt {}pt {}pt {}pt;", r2(m(0)), r2(m(1)), r2(m(2)), r2(m(3))));
        }
        if self.soft > 0.0 {
            // Four fading edges, one mask over the other.
            let s = r2(self.soft);
            let side = |to: &str| format!("linear-gradient(to {to}, transparent, #000 {s}pt, #000 calc(100% - {s}pt), transparent)");
            out.push_str(&format!("mask-image:{}, {};mask-composite:intersect;", side("right"), side("bottom")));
        }
        out
    }
}

/// Two decimals, as the editor's script rounds them.
pub fn r2(v: f64) -> f64 {
    (v * 100.0 + 0.5).floor() / 100.0 + 0.0
}

/// A name for what a drawing defines, from what it says (the script makes the same one).
fn key_of(text: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for c in text.encode_utf16() {
        h ^= u32::from(c);
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("d{h:x}")
}

/// An outline's letters and numbers, the numbers scaled.
pub fn scaled(d: &str, sx: f64, sy: f64) -> String {
    let mut out = String::new();
    let mut across = true;
    for token in d.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        match token.parse::<f64>() {
            Ok(v) => {
                out.push_str(&r2(v * if across { sx } else { sy }).to_string());
                across = !across;
            }
            Err(_) => {
                out.push_str(token);
                across = true;
            }
        }
    }
    out
}

/// The outline of a shape of w × h.
pub fn outline(kind: &str, geo: Option<&GeoX>, w: f64, h: f64) -> String {
    let kind = geo.map_or(kind, |g| g.kind.as_str());
    let rect = |radius: f64| {
        let r = radius.min(w / 2.0).min(h / 2.0);
        if r <= 0.0 {
            return format!("M 0 0 L {0} 0 L {0} {1} L 0 {1} Z", r2(w), r2(h));
        }
        let k = r * 0.447_715;
        let (a, b, c, d) = (r2(r), r2(w - r), r2(h - r), r2(k));
        let (e, f) = (r2(w - k), r2(h - k));
        format!("M {a} 0 L {b} 0 C {e} 0 {0} {d} {0} {a} L {0} {c} C {0} {f} {e} {1} {b} {1} L {a} {1} C {d} {1} 0 {f} 0 {c} L 0 {a} C 0 {d} {d} 0 {a} 0 Z", r2(w), r2(h))
    };
    if let Some(g) = geo {
        if !g.d.is_empty() {
            let side = |i: usize, now: f64| g.size.get(i).filter(|v| **v > 0.0).map_or(1.0, |v| now / v);
            return scaled(&g.d, side(0, w), side(1, h));
        }
    }
    match kind {
        "ellipse" => {
            let (x, y) = (w / 2.0, h / 2.0);
            let (a, b) = (x * 0.447_715, y * 0.447_715);
            format!(
                "M {W} {y} C {W} {f} {e} {H} {x} {H} C {a} {H} 0 {f} 0 {y} C 0 {b} {a} 0 {x} 0 C {e} 0 {W} {b} {W} {y} Z",
                W = r2(w),
                H = r2(h),
                x = r2(x),
                y = r2(y),
                a = r2(a),
                b = r2(b),
                e = r2(w - a),
                f = r2(h - b)
            )
        }
        "line" => format!("M 0 0 L {} {}", r2(w), r2(h)),
        "roundrect" => rect(10.0),
        _ => match (geo, crate::shapes::outline(kind)) {
            (None, Some(d)) => scaled(d, w / 21600.0, h / 21600.0),
            _ => rect(geo.map_or(0.0, |g| f64::from(g.round.min(50)) / 100.0 * w.min(h))),
        },
    }
}

/// The dashes of a line kind, in widths of the line.
fn dashes(kind: &str) -> &'static [f64] {
    match kind {
        "dash" => &[6.0, 3.0],
        "dot" => &[1.5, 2.0],
        "dashDot" => &[8.0, 3.0, 1.5, 3.0],
        "dashDotDot" => &[8.0, 3.0, 1.5, 3.0, 1.5, 3.0],
        "longDash" => &[12.0, 4.0],
        "circle" => &[0.01, 2.0],
        _ => &[],
    }
}

/// An arrow head at (x, y) that points along (dx, dy), and whether it is filled.
fn head(name: &str, size: u32, sw: f64, (x, y): (f64, f64), (dx, dy): (f64, f64)) -> Option<(String, bool)> {
    let long = (dx * dx + dy * dy).sqrt();
    if name.is_empty() || long <= 0.0 {
        return None;
    }
    let (dx, dy) = (dx / long, dy / long);
    let unit = sw.max(2.88);
    let len = unit * f64::from(2 + 2 * (size / 3).min(2));
    let half = unit * f64::from(1 + size % 3);
    let p = |along: f64, side: f64| format!("{} {}", r2(x - dx * along + dy * side), r2(y - dy * along - dx * side));
    let shape = name.trim_start_matches('-');
    let d = match shape {
        "spear" => format!("M {} L {} L {}", p(len, -half), p(0.0, 0.0), p(len, half)),
        "concave" => format!("M {} L {} L {} L {} Z", p(0.0, 0.0), p(len, -half), p(len * 0.7, 0.0), p(len, half)),
        "diamond" => format!("M {} L {} L {} L {} Z", p(0.0, 0.0), p(len / 2.0, -half), p(len, 0.0), p(len / 2.0, half)),
        "box" => format!("M {} L {} L {} L {} Z", p(0.0, -half), p(len, -half), p(len, half), p(0.0, half)),
        "circle" => {
            let (c, a, b) = (len / 2.0, len * 0.4, half * 0.8);
            let k = 0.552_285;
            format!(
                "M {} C {} {} {} C {} {} {} C {} {} {} C {} {} {} Z",
                p(c + a, 0.0),
                p(c + a, k * b),
                p(c + k * a, b),
                p(c, b),
                p(c - k * a, b),
                p(c - a, k * b),
                p(c - a, 0.0),
                p(c - a, -k * b),
                p(c - k * a, -b),
                p(c, -b),
                p(c + k * a, -b),
                p(c + a, -k * b),
                p(c + a, 0.0)
            )
        }
        _ => format!("M {} L {} L {} Z", p(0.0, 0.0), p(len, -half), p(len, half)),
    };
    Some((d, shape != "spear" && !name.starts_with('-')))
}

/// The first two different points of an outline and its last two.
fn ends(d: &str) -> Option<[(f64, f64); 4]> {
    let mut all: Vec<(f64, f64)> = Vec::new();
    let mut x = None;
    for token in d.split_whitespace() {
        match (token.parse::<f64>(), x) {
            (Ok(v), None) => x = Some(v),
            (Ok(v), Some(a)) => {
                if all.last() != Some(&(a, v)) {
                    all.push((a, v));
                }
                x = None;
            }
            _ => x = None,
        }
    }
    let n = all.len();
    (n >= 2).then(|| [all[0], all[1], all[n - 2], all[n - 1]])
}

/// The matrix that lays a shadow (src/editor/drawnlook.js has the same).
fn cast_matrix(c: &CastX, w: f64, h: f64) -> Option<[f64; 6]> {
    const FAR: f64 = 6.0;
    let mut m = match c.kind {
        1..=4 => [1.0, 0.0, 0.0, 1.0, if c.kind % 2 == 1 { -FAR } else { FAR }, if c.kind <= 2 { -FAR } else { FAR }],
        5..=12 => {
            let k = (c.kind - 5) % 4;
            let lean = if k % 2 == 0 { 0.567_56 } else { -0.567_56 };
            let flat = if k < 2 { 0.5 } else { -0.5 };
            [1.0, 0.0, lean, flat, -lean * h, h - flat * h]
        }
        13 => [0.75, 0.0, 0.0, 0.75, -FAR, -FAR],
        14 => [1.25, 0.0, 0.0, 1.25, -0.25 * w - FAR, -0.25 * h - FAR],
        _ => return None,
    };
    m[4] += c.dx;
    m[5] += c.dy;
    Some(m)
}

fn rgb(color: &str) -> [f64; 3] {
    let (r, g, b) = crate::util::rgb(color).unwrap_or((255, 255, 255));
    [f64::from(r), f64::from(g), f64::from(b)]
}

fn hex(c: [f64; 3]) -> String {
    let p = |v: f64| (v + 0.5).floor().clamp(0.0, 255.0) as u8;
    format!("#{:02x}{:02x}{:02x}", p(c[0]), p(c[1]), p(c[2]))
}

impl FillX {
    fn places(&self) -> Vec<f64> {
        let n = self.colors.len();
        (0..n).map(|i| if self.stops.len() == n { self.stops[i] / 100.0 } else { i as f64 / (n.max(2) - 1) as f64 }).collect()
    }
    /// The colour at `t` (0 … 1).
    fn at(&self, t: f64) -> String {
        let at = self.places();
        let i = at.iter().position(|p| *p >= t).unwrap_or(at.len() - 1).max(1).min(at.len() - 1);
        let (a, b) = (rgb(&self.colors[i - 1]), rgb(&self.colors[i]));
        let span = at[i] - at[i - 1];
        let k = if span > 0.0 { ((t - at[i - 1]) / span).clamp(0.0, 1.0) } else { 1.0 };
        hex([0, 1, 2].map(|j| a[j] + (b[j] - a[j]) * k))
    }
    /// The bands of its colours from the centre out: where each begins and its colour (None: smooth).
    fn bands(&self, n: u32) -> Vec<(f64, String)> {
        let mid = f64::from(if self.middle == 0 { 50 } else { self.middle }) / 100.0;
        let place = |v: f64| if v <= 0.5 { 2.0 * v * mid } else { mid + (v - 0.5) * 2.0 * (1.0 - mid) };
        (0..n).map(|i| (place(f64::from(i) / f64::from(n)), self.at(f64::from(i) / f64::from(n.max(2) - 1)))).collect()
    }
    /// A straight gradient's colours from one end of the box to the other (its centre has the first one).
    pub fn line_stops(&self) -> Vec<(f64, String)> {
        let a = self.angle.to_radians();
        let (dx, dy) = (a.sin(), -a.cos());
        let half = (dx.abs() + dy.abs()) / 2.0;
        let c = ((self.cx / 100.0 - 0.5) * dx + (self.cy / 100.0 - 0.5) * dy + half).clamp(0.0, 2.0 * half) / (2.0 * half);
        let list = self.stop_list();
        let mut all = Vec::new();
        if c > 0.001 {
            all.extend(list.iter().rev().map(|(p, v)| (c * (1.0 - p), v.clone())));
        }
        if c < 0.999 {
            all.extend(list.iter().map(|(p, v)| (c + (1.0 - c) * p, v.clone())));
        }
        all
    }
    pub fn stop_list(&self) -> Vec<(f64, String)> {
        if self.steps > 1 && self.steps < 64 {
            let b = self.bands(self.steps);
            let mut out = Vec::new();
            for (i, (at, color)) in b.iter().enumerate() {
                out.push((*at, color.clone()));
                out.push((b.get(i + 1).map_or(1.0, |n| n.0), color.clone()));
            }
            return out;
        }
        self.places().into_iter().zip(self.colors.iter().cloned()).collect()
    }
    /// How a picture looks in it (CSS filter).
    fn filter(&self) -> String {
        let mut f = Vec::new();
        let wash = crate::objx::washed(self.brightness as f32, self.contrast as f32, &self.tone);
        if let Some(wash) = &wash {
            f.push(wash.clone());
        } else if self.brightness != 0.0 {
            f.push(format!("brightness({})", r2(1.0 + self.brightness / 100.0)));
        }
        if wash.is_none() && self.contrast != 0.0 {
            f.push(format!("contrast({})", r2(1.0 + self.contrast / 100.0)));
        }
        match self.tone.as_str() {
            "gray" if wash.is_none() => f.push("grayscale(1)".into()),
            "black" => f.push("grayscale(1) contrast(100)".into()),
            _ => {}
        }
        if f.is_empty() { String::new() } else { format!(" style=\"filter:{}\"", f.join(" ")) }
    }
}

/// The fill: (what it defines, what is drawn inside the outline `clip`, the paint of the outline itself).
fn paint(fill: Option<&FillX>, color: &str, d: &str, w: f64, h: f64) -> (String, String, String) {
    let plain = || if color.is_empty() { "none".to_string() } else { color.to_string() };
    let Some(f) = fill else { return (String::new(), String::new(), plain()) };
    let many = |v: &[f64]| v.iter().map(|n| r2(*n).to_string()).collect::<Vec<_>>().join(",");
    // (Of a picture its length and its end: enough to tell it from another.)
    let end: String = f.src.chars().rev().take(40).collect();
    let key = key_of(&[f.kind.clone(), many(&[f.angle, f.cx, f.cy, f.steps.into(), f.middle.into()]), f.colors.join(","), many(&f.stops), f.src.len().to_string(), end, many(&f.size), f.mode.clone(), many(&[f.brightness, f.contrast]), f.tone.clone(), f.pattern.clone(), f.ink.clone(), color.to_string(), d.to_string(), many(&[w, h])].join("|"));
    let clip = |inner: String| (format!("<clipPath id=\"{key}c\"><path d=\"{d}\"/></clipPath>"), format!("<g clip-path=\"url(#{key}c)\">{inner}</g>"), "none".to_string());
    if f.colors.len() >= 2 {
        let (cx, cy) = (w * f.cx / 100.0, h * f.cy / 100.0);
        let stops = |list: Vec<(f64, String)>| list.iter().map(|(at, c)| format!("<stop offset=\"{}\" stop-color=\"{c}\"/>", r2(at * 100.0) / 100.0)).collect::<String>();
        match f.kind.as_str() {
            "radial" => {
                let (a, b) = (cx.max(w - cx), cy.max(h - cy));
                let r = r2((a * a + b * b).sqrt());
                return (format!("<radialGradient id=\"{key}\" gradientUnits=\"userSpaceOnUse\" cx=\"{}\" cy=\"{}\" r=\"{r}\">{}</radialGradient>", r2(cx), r2(cy), stops(f.stop_list())), String::new(), format!("url(#{key})"));
            }
            "square" => {
                let n = if f.steps > 1 { f.steps.min(48) } else { 48 };
                let r = cx.max(w - cx).max(cy).max(h - cy);
                let mut bands = f.bands(n);
                bands.reverse();
                let last = f.at(1.0);
                let mut inner = format!("<rect x=\"0\" y=\"0\" width=\"{}\" height=\"{}\" fill=\"{last}\"/>", r2(w), r2(h));
                let mut end = 1.0;
                for (at, c) in &bands {
                    let k = r * end;
                    inner.push_str(&format!("<rect x=\"{}\" y=\"{}\" width=\"{2}\" height=\"{2}\" fill=\"{c}\"/>", r2(cx - k), r2(cy - k), r2(k * 2.0)));
                    end = *at;
                }
                return clip(format!("<g transform=\"rotate({} {} {})\">{inner}</g>", r2(f.angle), r2(cx), r2(cy)));
            }
            "conical" => {
                // Both ways round from its angle to the opposite side.
                let n = if f.steps > 1 { f.steps.min(60) } else { 60 };
                let r = w + h;
                let mut inner = format!("<rect x=\"0\" y=\"0\" width=\"{}\" height=\"{}\" fill=\"{}\"/>", r2(w), r2(h), f.at(1.0));
                let spot = |deg: f64| {
                    let a = deg.to_radians();
                    format!("{} {}", r2(cx + r * a.sin()), r2(cy - r * a.cos()))
                };
                for i in 0..n {
                    let c = f.at(f64::from(i) / f64::from(n - 1));
                    let step = 180.0 / f64::from(n);
                    for side in [1.0, -1.0] {
                        let (a, b) = (f.angle + side * f64::from(i) * step, f.angle + side * (f64::from(i + 1) * step + 0.5));
                        inner.push_str(&format!("<path d=\"M {} {} L {} L {} Z\" fill=\"{c}\"/>", r2(cx), r2(cy), spot(a), spot(b)));
                    }
                }
                return clip(inner);
            }
            _ => {
                let a = f.angle.to_radians();
                let (dx, dy) = (a.sin(), -a.cos());
                let half = (dx.abs() * w + dy.abs() * h) / 2.0;
                let (x1, y1) = (w / 2.0 - dx * half, h / 2.0 - dy * half);
                // The first colour stands at the centre, the last at both far ends.
                let c = if half > 0.0 { (((cx - x1) * dx + (cy - y1) * dy) / (2.0 * half)).clamp(0.0, 1.0) } else { 0.0 };
                let list = f.stop_list();
                let mut all = Vec::new();
                if c > 0.001 {
                    all.extend(list.iter().rev().map(|(p, v)| (c * (1.0 - p), v.clone())));
                }
                if c < 0.999 {
                    all.extend(list.iter().map(|(p, v)| (c + (1.0 - c) * p, v.clone())));
                }
                return (
                    format!("<linearGradient id=\"{key}\" gradientUnits=\"userSpaceOnUse\" x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\">{}</linearGradient>", r2(x1), r2(y1), r2(w / 2.0 + dx * half), r2(h / 2.0 + dy * half), stops(all)),
                    String::new(),
                    format!("url(#{key})"),
                );
            }
        }
    }
    if !f.src.is_empty() {
        let (pw, ph) = if f.size.len() == 2 && f.size[0] > 0.0 && f.size[1] > 0.0 { (f.size[0], f.size[1]) } else { (w, h) };
        let src = html_escape(&f.src);
        let img = |x: f64, y: f64, a: f64, b: f64, keep: &str| format!("<image href=\"{src}\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"{keep}\"{}/>", r2(x), r2(y), r2(a), r2(b), f.filter());
        let under = if color.is_empty() { String::new() } else { format!("<rect x=\"0\" y=\"0\" width=\"{}\" height=\"{}\" fill=\"{color}\"/>", r2(w), r2(h)) };
        let mode = f.mode.as_str();
        if mode.starts_with("tile") {
            let (x, y) = (if mode == "tileRight" { w - pw } else { 0.0 }, if mode == "tileBottom" { h - ph } else { 0.0 });
            let (tw, th) = (if mode == "tileTop" || mode == "tileBottom" || mode == "tile" { w } else { pw }, if mode == "tileLeft" || mode == "tileRight" || mode == "tile" { h } else { ph });
            let (defs, inner, none) = clip(format!("{under}<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"url(#{key}p)\"/>", r2(x), r2(y), r2(tw), r2(th)));
            return (format!("<pattern id=\"{key}p\" patternUnits=\"userSpaceOnUse\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\">{}</pattern>{defs}", r2(x), r2(y), r2(pw), r2(ph), img(0.0, 0.0, pw, ph, "none")), inner, none);
        }
        let picture = match mode {
            "fit" | "" => img(0.0, 0.0, w, h, "none"),
            // (Files that say no way show it whole.)
            "zoom" | "none" => img(0.0, 0.0, w, h, "xMidYMid meet"),
            _ => {
                let name = mode.to_ascii_lowercase();
                let x = if name.contains("left") { 0.0 } else if name.contains("right") { w - pw } else { (w - pw) / 2.0 };
                let y = if name.contains("top") { 0.0 } else if name.contains("bottom") { h - ph } else { (h - ph) / 2.0 };
                img(x, y, pw, ph, "none")
            }
        };
        return clip(under + &picture);
    }
    if let Some((name, _, tile)) = crate::objx::PATTERNS.iter().find(|(n, ..)| *n == f.pattern) {
        let ink = if f.ink.is_empty() { "#808080" } else { f.ink.as_str() };
        let under = if color.is_empty() { String::new() } else { format!("<rect width=\"8\" height=\"8\" fill=\"{color}\"/>") };
        let look = if name.starts_with('p') { format!("fill=\"{ink}\"") } else { format!("fill=\"none\" stroke=\"{ink}\" stroke-width=\"1\"") };
        return (format!("<pattern id=\"{key}p\" patternUnits=\"userSpaceOnUse\" width=\"8\" height=\"8\" patternTransform=\"scale(0.75)\">{under}<path d=\"{tile}\" {look}/></pattern>"), String::new(), format!("url(#{key}p)"));
    }
    (String::new(), String::new(), plain())
}

/// The drawing of a shape: an SVG over its box (its lines, heads and shadow may go past it).
pub fn drawing(kind: &str, obj: &ObjX, (w, h): (f64, f64), fill: &str, stroke: &str, sw: f64, flip: (bool, bool)) -> String {
    let line = obj.line.clone().unwrap_or_default();
    let d = outline(kind, obj.geo.as_ref(), w, h);
    let open = !d.ends_with('Z');
    let see = |alpha: f64, name: &str| if alpha > 0.0 { format!(" {name}=\"{}\"", r2(1.0 - alpha.min(100.0) / 100.0)) } else { String::new() };
    let (mut defs, inner, flat) = if open && obj.fill.is_none() { (String::new(), String::new(), "none".to_string()) } else { paint(obj.fill.as_ref(), fill, &d, w, h) };
    let clear = obj.fill.as_ref().map_or(0.0, |f| f.alpha);
    let drawn = sw > 0.0 && line.kind != "none";
    let ink = if stroke.is_empty() { "#000000" } else { stroke };
    let dash = dashes(&line.kind);
    let mut stroked = format!(" stroke-width=\"{}\"", r2(sw));
    if !dash.is_empty() {
        stroked.push_str(&format!(" stroke-dasharray=\"{}\"", dash.iter().map(|v| r2(v * sw.max(0.5)).to_string()).collect::<Vec<_>>().join(" ")));
    }
    stroked.push_str(match (line.kind.as_str(), line.cap.as_str()) {
        ("circle", _) => " stroke-linecap=\"round\"",
        (_, "square") if dash.is_empty() => " stroke-linecap=\"square\"",
        (_, "") if dash.is_empty() && open => " stroke-linecap=\"round\"",
        _ => "",
    });
    let mut body = String::new();
    if let Some(m) = obj.cast.as_ref().and_then(|c| cast_matrix(c, w, h)) {
        let c = obj.cast.as_ref().map(|c| if c.color.is_empty() { "#b2b2b2".to_string() } else { c.color.clone() }).unwrap_or_default();
        let m = m.map(|v| ((v * 10000.0 + 0.5).floor() / 10000.0 + 0.0).to_string()).join(" ");
        let filled = flat != "none" || !inner.is_empty();
        let edge = if drawn { format!(" stroke=\"{c}\"{stroked}") } else { String::new() };
        body.push_str(&format!("<path d=\"{d}\" transform=\"matrix({m})\" fill=\"{}\"{edge}{}/>", if filled { c.as_str() } else { "none" }, see(obj.cast.as_ref().map_or(0.0, |c| c.alpha), "opacity")));
    }
    if !inner.is_empty() {
        body.push_str(&if clear > 0.0 { format!("<g{}>{inner}</g>", see(clear, "opacity")) } else { inner });
    }
    let paint = format!(" fill=\"{flat}\"{}", if flat == "none" { String::new() } else { see(clear, "fill-opacity") });
    let edge = if drawn { format!(" stroke=\"{ink}\"{stroked} stroke-linejoin=\"miter\"{}", see(line.alpha, "stroke-opacity")) } else { String::new() };
    body.push_str(&format!("<path d=\"{d}\"{paint}{edge}/>"));
    // Two or three lines: the middle of the wide one is taken out.
    if drawn && sw >= 1.5 && matches!(line.kind.as_str(), "double" | "thinThick" | "thickThin" | "triple") {
        let part = if line.kind == "double" { 0.4 } else { 0.25 };
        body.push_str(&format!("<path d=\"{d}\" fill=\"none\" stroke=\"#ffffff\" stroke-width=\"{}\"/>", r2(sw * part)));
        if line.kind == "triple" {
            body.push_str(&format!("<path d=\"{d}\" fill=\"none\" stroke=\"{ink}\" stroke-width=\"{}\"/>", r2(sw * 0.1)));
        }
    }
    if let (true, true, Some([a, b, y, z])) = (drawn, open, ends(&d)) {
        for (name, size, at, along) in [(&line.head, line.head_size, a, (a.0 - b.0, a.1 - b.1)), (&line.tail, line.tail_size, z, (z.0 - y.0, z.1 - y.1))] {
            if let Some((p, full)) = head(name, size, sw, at, along) {
                body.push_str(&format!("<path d=\"{p}\" fill=\"{}\" stroke=\"{ink}\" stroke-width=\"{}\"{}/>", if full { ink } else if p.ends_with('Z') { "#ffffff" } else { "none" }, if full { 0.0 } else { r2((sw * 0.5).max(0.5)) }, see(line.alpha, "opacity")));
            }
        }
    }
    if !defs.is_empty() {
        defs = format!("<defs>{defs}</defs>");
    }
    format!(
        "<svg class=\"draw\" xmlns=\"http://www.w3.org/2000/svg\" contenteditable=\"false\" viewBox=\"0 0 {0} {1}\" preserveAspectRatio=\"none\" style=\"position:absolute;left:0;top:0;width:100%;height:100%;min-width:1pt;min-height:1pt;overflow:visible;pointer-events:none;{2}\">{defs}{body}</svg>",
        r2(w.max(1.0)),
        r2(h.max(1.0)),
        // (Its text is not mirrored with it.)
        if flip.0 || flip.1 { format!("scale:{} {};", if flip.0 { -1 } else { 1 }, if flip.1 { -1 } else { 1 }) } else { String::new() }
    )
}

/// The CSS of the box a shape's text is in (src/editor/drawnlook.js writes the same).
pub fn body_style(obj: &ObjX) -> String {
    if let Some((left, width, gap)) = beside(obj) {
        // The object stands at one side of its frame, its caption in the rest (the style sheet's .beside).
        let (pad, at) = if left { (format!("0 calc(100% - {}pt) 0 0", r2(width)), r2(width + gap)) } else { (format!("0 0 0 calc(100% - {}pt)", r2(width)), 0.0) };
        let v = match obj.cap.as_ref().map_or("", |c| c.valign.as_str()) {
            "middle" => "justify-content:safe center;",
            "bottom" => "justify-content:safe flex-end;",
            _ => "",
        };
        return format!("position:absolute;inset:0;overflow:visible;display:flex;flex-direction:column;box-sizing:border-box;padding:{pad};--at:{at}pt;{v}");
    }
    let p = |i: usize| if obj.pad.len() == 4 { r2(obj.pad[i]) } else { [2.0, 4.0, 2.0, 4.0][i] };
    let mut out = format!("position:absolute;inset:0;overflow:visible;display:flex;flex-direction:column;box-sizing:border-box;padding:{}pt {}pt {}pt {}pt;", p(0), p(1), p(2), p(3));
    match obj.valign.as_str() {
        "middle" => out.push_str("justify-content:safe center;"),
        "bottom" => out.push_str("justify-content:safe flex-end;"),
        _ => {}
    }
    match obj.direction.as_str() {
        "vertical" => out.push_str("writing-mode:vertical-rl;"),
        "down" => out.push_str("writing-mode:vertical-rl;text-orientation:sideways;"),
        _ => {}
    }
    out
}

/// A frame whose caption stands beside its object: whether on the left, how wide, how far.
pub fn beside(obj: &ObjX) -> Option<(bool, f64, f64)> {
    let cap = obj.cap.as_ref().filter(|c| obj.frame && matches!(c.side.as_str(), "left" | "right"))?;
    Some((cap.side == "left", if cap.width > 0.0 { cap.width } else { 85.04 }, cap.gap))
}

/// The plain text of what is written in a shape.
pub fn plain(blocks: &[crate::model::Block]) -> String {
    use crate::model::Block;
    let mut lines = Vec::new();
    for b in blocks {
        match b {
            Block::Paragraph(p) => lines.push(p.plain()),
            Block::Table(t) => lines.extend(t.rows.iter().flat_map(|r| &r.cells).map(|c| plain(&c.blocks))),
            _ => {}
        }
    }
    lines.join("\n")
}

/// Is the shape shown by a drawing of its own (and not as a plain CSS box)?
pub fn is_drawn(shape: &Shape) -> bool {
    shape.kind == "group" || !shape.blocks.is_empty() || !shape.parts.is_empty() || shape.fx.obj.as_ref().is_some_and(|o| o.geo.is_some() || o.fill.is_some() || o.line.is_some() || o.cast.is_some() || o.pad.len() == 4)
}
