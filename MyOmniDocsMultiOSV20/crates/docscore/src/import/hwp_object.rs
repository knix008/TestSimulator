//! Pictures, drawn shapes, text boxes, groups, embedded objects, charts, equations and form fields of
//! the HWP family, made into the model's: hwp.rs, hwp3.rs and hwpx.rs read them into the same raw form
//! (hwp_drawing.rs, hwpx_drawing.rs), and what becomes of it is worked out here.

use super::hwp_table::{RawCaption, RawPlace};
use super::hwpdoc::ParaOut;
use crate::drawx::{r2, CapX, CastX, EqX, FillX, FormX, GeoX, LineX, ObjX};
use crate::model::*;
use crate::objx::ImageX;

/// Lengths are HWPUNIT (100 to a point).
#[derive(Default)]
pub struct RawObject {
    pub place: RawPlace,
    /// The line spacing counts its height (as a letter).
    pub line_spacing: bool,
    pub keep_size: bool,
    pub locked: bool,
    /// What its width and height are a share of: "" (an own size), paper, page, column, para.
    pub width_by: &'static str,
    pub height_by: &'static str,
    /// What its caption counts as: 0 none, 1 picture, 2 table, 3 equation.
    pub number: u8,
    pub caption: Option<RawCaption>,
    pub part: Part,
}

#[derive(Default, Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    #[default]
    Rect,
    Picture,
    Ole,
    Line,
    Link,
    Ellipse,
    Arc,
    Poly,
    Curve,
    Group,
    Art,
    Equation,
    Form,
}

#[derive(Default, Clone)]
pub struct Part {
    pub kind: Kind,
    /// The size its points are said in, and its size now.
    pub own: (f64, f64),
    pub cur: (f64, f64),
    /// From its own points to the whole object's: x = a·x + b·y + tx, y = c·x + d·y + ty.
    pub matrix: [f64; 6],
    pub flip: (bool, bool),
    pub angle: f64,
    pub id: u32,
    pub line: Option<RawLine>,
    pub color: String,
    pub fill: FillX,
    /// The picture a fill shows: its number in the file.
    pub fill_picture: String,
    pub cast: Option<CastX>,
    pub text: Option<RawText>,
    pub geo: GeoX,
    /// A picture's: its number in the file, shown part (left, top, right, bottom), whole size, room inside (left, right, top, bottom), look.
    pub file: String,
    pub part: [i64; 4],
    pub whole: (i64, i64),
    pub pad: [i64; 4],
    pub look: ImageX,
    pub soft: f64,
    /// A chart as the packages write one.
    pub chart: String,
    pub eq: EqX,
    pub form: FormX,
    pub art: crate::drawx::ArtX,
    pub parts: Vec<Part>,
    pub href: String,
    /// A film: the piece of a web page that shows it, or its file.
    pub film: Option<(String, String)>,
    /// The same to be written: with the number of its file (0: none).
    pub video: Option<(crate::drawx::VideoX, usize)>,
}

#[derive(Default, Clone)]
pub struct RawLine {
    pub color: String,
    pub width: f64,
    pub look: LineX,
}

#[derive(Default, Clone)]
pub struct RawText {
    /// Left, right, top, bottom.
    pub pad: [i64; 4],
    pub valign: u8,
    /// "", vertical, down.
    pub direction: &'static str,
    pub blocks: Vec<Block>,
    /// Its number and that of the box its text goes on in (0: none).
    pub flow: (u32, u32),
}

/// What the binary format has no place for, kept in a stream of our own beside its text, by the objects' numbers.
#[derive(Default, Clone, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Own {
    /// 4 along the outline, 5 into it.
    #[serde(skip_serializing_if = "is_zero")]
    pub wrap: u8,
    /// Text boxes whose text flows on (RawText::flow).
    #[serde(skip_serializing_if = "is_alone")]
    pub flow: (u32, u32),
}
pub const OWN_STREAM: &str = "/DocOptions/ObjectNotes";
pub type Owned = std::collections::BTreeMap<String, Own>;
fn is_zero(n: &u8) -> bool {
    *n == 0
}
fn is_alone(n: &(u32, u32)) -> bool {
    *n == (0, 0)
}

/// A file of the document: its bytes and name, or where the linked one is.
pub enum File {
    Data(Vec<u8>, String),
    Link(String),
}

pub type Files<'a> = &'a mut dyn FnMut(&str) -> Option<File>;

pub const LINES: [&str; 12] = ["none", "", "dash", "dot", "dashDot", "dashDotDot", "longDash", "circle", "double", "thinThick", "thickThin", "triple"];
pub const HEADS: [&str; 7] = ["", "arrow", "spear", "concave", "diamond", "circle", "box"];
pub const MODES: [&str; 16] = ["tile", "tileTop", "tileBottom", "tileLeft", "tileRight", "fit", "center", "top", "bottom", "left", "topLeft", "bottomLeft", "right", "topRight", "bottomRight", "zoom"];
pub const GRADIENTS: [&str; 5] = ["", "linear", "radial", "conical", "square"];

/// A line's head by its number: an open one has a "-" before it.
pub fn head(n: u32, filled: bool) -> String {
    let name = HEADS.get(n as usize).copied().unwrap_or("arrow");
    if n >= 4 && !filled { format!("-{name}") } else { name.into() }
}

fn pt(v: f64) -> f64 {
    r2(v / 100.0)
}
fn pt32(v: f64) -> f32 {
    crate::util::round2(v as f32 / 100.0)
}

/// An address as the family writes one: some signs have a \\ before them, and how to open it comes after a ";".
pub fn address(said: &str) -> String {
    let mut out = String::new();
    // (A bookmark of the same document has a "?" before it.)
    let said = said.trim();
    if let Some(mark) = said.strip_prefix('?') {
        return format!("#{}", mark.split(';').next().unwrap_or("").trim());
    }
    let mut it = said.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '\\' if matches!(it.peek(), Some('\\' | ':' | ';')) => out.extend(it.next()),
            ';' => break,
            c => out.push(c),
        }
    }
    out
}

/// Where the shown part of a picture, a fill … comes from: what the page shows, and the file itself when that is another.
pub fn shown(bytes: &[u8], name: &str) -> (String, String) {
    match crate::picconv::shown(bytes, name) {
        Some((made, as_name)) => (crate::util::data_url(&made, &as_name), crate::util::packed_url(bytes, name)),
        None => (crate::util::data_url(bytes, name), String::new()),
    }
}

/// The format of a list whose bullet is a picture.
pub fn bullet(file: Option<&(Vec<u8>, String)>) -> String {
    file.map(|(bytes, name)| shown(bytes, name).0).filter(|src| src.starts_with("data:image/")).map_or_else(|| "disc".into(), |src| format!("bullet:{src}"))
}

/// A grey box that stands for a picture that is not there, with its name.
pub fn missing(name: &str, (w, h): (f64, f64)) -> String {
    let (w, h) = (r2(w.max(8.0)), r2(h.max(8.0)));
    let label: String = name.rsplit(['/', '\\']).next().unwrap_or(name).chars().take(40).collect();
    let size = r2((h / 4.0).clamp(4.0, 10.0));
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{w}pt" height="{h}pt" viewBox="0 0 {w} {h}"><rect x="0.5" y="0.5" width="{}" height="{}" fill="#f2f2f2" stroke="#a0a0a0" stroke-dasharray="4 3"/><path d="M0 0L{w} {h}M{w} 0L0 {h}" stroke="#d0d0d0" stroke-width="0.5"/><text x="{}" y="{}" font-size="{size}" font-family="sans-serif" fill="#505050" text-anchor="middle">{}</text></svg>"##,
        r2(w - 1.0),
        r2(h - 1.0),
        r2(w / 2.0),
        r2(h / 2.0 + size / 3.0),
        crate::util::html_escape(&label)
    );
    crate::util::data_url(svg.as_bytes(), "missing.svg")
}

/// A shape's points as an outline.
pub fn path(kind: Kind, geo: &GeoX) -> String {
    let p = |q: [f64; 2]| format!("{} {}", r2(q[0]), r2(q[1]));
    let pts = &geo.pts;
    let mix = |a: [f64; 2], k: f64, b: [f64; 2], m: f64| [a[0] * k + b[0] * m, a[1] * k + b[1] * m];
    let round = |from: [f64; 2], u: [f64; 2], v: [f64; 2], to: [f64; 2]| {
        // (A quarter of an ellipse that leaves along v and comes in along u.)
        const K: f64 = 0.552_285;
        format!("C {} {} {}", p([from[0] + v[0] * K, from[1] + v[1] * K]), p([to[0] + u[0] * K, to[1] + u[1] * K]), p(to))
    };
    match kind {
        Kind::Line if pts.len() == 2 => format!("M {} L {}", p(pts[0]), p(pts[1])),
        Kind::Link if pts.len() >= 2 => {
            let round_link = geo.attr >= 6;
            let (a, z) = (pts[0], pts[pts.len() - 1]);
            let inner = &pts[1..pts.len() - 1];
            let vec = |a: [f64; 2], b: [f64; 2]| [b[0] - a[0], b[1] - a[1]];
            match (round_link, inner) {
                (true, [c]) => format!("M {} {}", p(a), round(a, vec(z, *c), vec(a, *c), z)),
                (true, [c, d]) => {
                    let m = mix(*c, 0.5, *d, 0.5);
                    format!("M {} {} {}", p(a), round(a, vec(m, *c), vec(a, *c), m), round(m, vec(z, *d), vec(m, *d), z))
                }
                _ => format!("M {}{}", p(a), pts[1..].iter().map(|q| format!(" L {}", p(*q))).collect::<String>()),
            }
        }
        Kind::Poly if pts.len() >= 2 => {
            let closed = pts.len() > 2 && pts[0] == pts[pts.len() - 1];
            let body: String = pts[1..pts.len() - usize::from(closed)].iter().map(|q| format!(" L {}", p(*q))).collect();
            format!("M {}{body}{}", p(pts[0]), if closed { " Z" } else { "" })
        }
        Kind::Curve if pts.len() >= 2 => {
            let n = pts.len();
            let bent = |i: usize| geo.seg.get(i).copied().unwrap_or(0) != 0;
            let ring = n > 2 && pts[0] == pts[n - 1] && bent(0) && bent(n - 2);
            let mut out = format!("M {}", p(pts[0]));
            let mut last: Option<[f64; 2]> = None;
            for i in 0..n - 1 {
                let (a, b) = (pts[i], pts[i + 1]);
                if !bent(i) {
                    out.push_str(&format!(" L {}", p(b)));
                    last = None;
                    continue;
                }
                // It goes through its points: at each, along the line between the ones beside it.
                let after = if i + 2 < n && bent(i + 1) { Some(pts[i + 2]) } else if ring && i + 2 == n { Some(pts[1]) } else { None };
                let before = if i > 0 && bent(i - 1) { Some(pts[i - 1]) } else if ring && i == 0 { Some(pts[n - 2]) } else { None };
                let c2 = after.map(|q| [b[0] - (q[0] - a[0]) / 6.0, b[1] - (q[1] - a[1]) / 6.0]);
                let c1 = last.map(|q| [2.0 * a[0] - q[0], 2.0 * a[1] - q[1]]).or_else(|| before.map(|q| [a[0] + (b[0] - q[0]) / 6.0, a[1] + (b[1] - q[1]) / 6.0]));
                let (c1, c2) = match (c1, c2) {
                    (Some(x), Some(y)) => (x, y),
                    (None, Some(y)) => (mix(a, 0.5, y, 0.5), y),
                    (Some(x), None) => (x, mix(x, 0.5, b, 0.5)),
                    (None, None) => (mix(a, 2.0 / 3.0, b, 1.0 / 3.0), mix(a, 1.0 / 3.0, b, 2.0 / 3.0)),
                };
                out.push_str(&format!(" C {} {} {}", p(c1), p(c2), p(b)));
                last = Some(c2);
            }
            if n > 2 && pts[0] == pts[n - 1] {
                out.push_str(" Z");
            }
            out
        }
        Kind::Arc if pts.len() >= 3 => {
            let (c, a, b) = (pts[0], pts[1], pts[2]);
            let (u, v) = ([a[0] - c[0], a[1] - c[1]], [b[0] - c[0], b[1] - c[1]]);
            let end = match geo.arc.as_str() {
                "pie" => format!(" L {} Z", p(c)),
                "chord" => " Z".into(),
                _ => String::new(),
            };
            format!("M {} {}{end}", p(a), round(a, u, v, b))
        }
        // A part of an ellipse: centre, both axes' ends, where it begins and where it ends.
        Kind::Ellipse if pts.len() >= 5 && geo.attr & 2 != 0 => {
            let (c, rx, ry) = (pts[0], (pts[1][0] - pts[0][0]).hypot(pts[1][1] - pts[0][1]).max(0.01), (pts[2][0] - pts[0][0]).hypot(pts[2][1] - pts[0][1]).max(0.01));
            let at = |q: [f64; 2]| ((q[1] - c[1]) / ry).atan2((q[0] - c[0]) / rx);
            let (from, to) = (at(pts[3]), at(pts[4]));
            let mut sweep = to - from;
            while sweep >= -1e-6 {
                sweep -= std::f64::consts::TAU;
            }
            let steps = (sweep.abs() / std::f64::consts::FRAC_PI_2).ceil().max(1.0);
            let step = sweep / steps;
            let k = 4.0 / 3.0 * (step / 4.0).tan();
            let spot = |t: f64| [c[0] + rx * t.cos(), c[1] + ry * t.sin()];
            let mut out = format!("M {}", p(spot(from)));
            for i in 0..steps as usize {
                let (t0, t1) = (from + step * i as f64, from + step * (i + 1) as f64);
                let (s, e) = (spot(t0), spot(t1));
                out.push_str(&format!(" C {} {} {}", p([s[0] - k * rx * t0.sin(), s[1] + k * ry * t0.cos()]), p([e[0] + k * rx * t1.sin(), e[1] - k * ry * t1.cos()]), p(e)));
            }
            match geo.arc.as_str() {
                "pie" => out.push_str(&format!(" L {} Z", p(c))),
                "chord" => out.push_str(" Z"),
                _ => {}
            }
            out
        }
        _ => String::new(),
    }
}

/// A part's corner, size, angle and mirroring in the whole object, from its matrix.
fn laid(part: &Part) -> (f64, f64, f64, f64, f64, bool) {
    let [a, b, tx, c, d, ty] = part.matrix;
    let (w, h) = (part.own.0 * a.hypot(c), part.own.1 * b.hypot(d));
    let (w, h) = (if part.own.0 > 0.0 && a.hypot(c) > 0.0 { w } else { part.cur.0 }, if part.own.1 > 0.0 && b.hypot(d) > 0.0 { h } else { part.cur.1 });
    let (mx, my) = (a * part.own.0 / 2.0 + b * part.own.1 / 2.0 + tx, c * part.own.0 / 2.0 + d * part.own.1 / 2.0 + ty);
    let angle = if a == 0.0 && c == 0.0 { (-b).atan2(d) } else { c.atan2(a) }.to_degrees();
    let angle = if angle.abs() < 0.05 { 0.0 } else { angle };
    (mx - w / 2.0, my - h / 2.0, w, h, angle, a * d - b * c < 0.0)
}

fn size_of(part: &Part, whole: (f64, f64)) -> (f64, f64) {
    let side = |cur: f64, whole: f64, own: f64| if cur > 0.0 { cur } else if whole > 1.0 && part.angle == 0.0 { whole } else if part.cur == (0.0, 0.0) { own } else { cur };
    (side(part.cur.0, whole.0, part.own.0), side(part.cur.1, whole.1, part.own.1))
}

/// The inline a part becomes, of w × h HWPUNIT (its place comes after).
fn inline(part: Part, (w, h): (f64, f64), files: Files, name: &str) -> Inline {
    let size = (pt(w), pt(h));
    let mut fx = part.look.clone();
    fx.rotate = (part.angle as f32).rem_euclid(360.0);
    (fx.flip_h, fx.flip_v) = part.flip;
    let mut obj = ObjX { id: part.id, soft: pt(part.soft), href: part.href.clone(), ..Default::default() };
    if part.own.0 > 0.0 && part.own.1 > 0.0 {
        obj.own = vec![pt(part.own.0), pt(part.own.1)];
    }
    match part.kind {
        Kind::Picture => {
            let mut image = Image { width: pt32(w), height: pt32(h), alt: name.into(), ..Default::default() };
            match files(&part.file) {
                Some(File::Data(bytes, file)) => {
                    fx.crop = super::hwpdoc::crop(&bytes, part.whole, part.part);
                    let (src, original) = shown(&bytes, &file);
                    (image.src, obj.file) = (src, original);
                }
                Some(File::Link(at)) => (image.src, obj.link) = (missing(&at, size), at),
                None if part.film.is_some() => image.src = super::hwp_video::picture(size),
                None => (image.src, obj.missing) = (missing(name, size), true),
            }
            if let Some((code, file)) = &part.film {
                obj.video = Some(match files(file) {
                    _ if !code.is_empty() => super::hwp_video::on_web(code),
                    Some(File::Data(bytes, name)) => super::hwp_video::held(&bytes, &name),
                    Some(File::Link(at)) => crate::drawx::VideoX { name: at.rsplit(['/', '\\']).next().unwrap_or("").into(), src: at, ..Default::default() },
                    None => Default::default(),
                });
            }
            if part.pad.iter().any(|v| *v != 0) {
                let [l, r, t, b] = part.pad.map(|v| pt(v as f64));
                obj.pad = vec![t, r, b, l];
            }
            if let Some(line) = part.line.filter(|l| l.width > 0.0 && l.look.kind != "none") {
                let style = match line.look.kind.as_str() {
                    "dash" | "longDash" | "dashDot" | "dashDotDot" => "dashed",
                    "dot" | "circle" => "dotted",
                    "double" | "thinThick" | "thickThin" | "triple" => "double",
                    _ => "solid",
                };
                fx.border = crate::cellborders::line(pt32(line.width), style, &line.color);
                if line.look != LineX::default() {
                    obj.line = Some(line.look);
                }
            }
            fx.obj = some(obj);
            image.fx = fx;
            Inline::Image(image)
        }
        Kind::Ole => {
            let mut image = Image { width: pt32(w), height: pt32(h), alt: name.into(), ..Default::default() };
            if let Some(File::Data(bytes, file)) = files(&part.file) {
                let look = super::hwp_ole::look(&bytes);
                obj.ole = crate::util::data_url(super::hwp_ole::compound(&bytes).unwrap_or(&bytes), &file);
                image.graphic = look.chart.or_else(|| chart(&part.chart));
                image.src = match (look.picture, &image.graphic) {
                    (Some((made, made_name)), _) => shown(&made, &made_name).0,
                    (None, Some(g)) => crate::graphics::picture_for(g),
                    _ => String::new(),
                };
            } else {
                image.graphic = chart(&part.chart);
                image.src = image.graphic.as_ref().map(crate::graphics::picture_for).unwrap_or_default();
            }
            if image.src.is_empty() {
                image.src = missing(if name.is_empty() { "OLE" } else { name }, size);
            }
            fx.obj = some(obj);
            image.fx = fx;
            Inline::Image(image)
        }
        Kind::Equation => {
            let mut eq = part.eq;
            eq.tex = crate::hwpeq::to_tex(&eq.script);
            eq.own = vec![size.0, size.1];
            let tex = eq.tex.clone();
            (obj.eq, obj.own) = (Some(eq), Vec::new());
            fx.obj = some(obj);
            Inline::Equation { tex, place: Place { fx: Some(Box::new(fx)), ..Default::default() } }
        }
        Kind::Form => {
            let shape = super::hwp_form::shape(part.form, size, fx, obj);
            Inline::Shape(shape)
        }
        Kind::Art => {
            let (line, fill) = (part.line.clone().unwrap_or_default(), if part.color.is_empty() { part.fill.colors.first().cloned().unwrap_or_default() } else { part.color.clone() });
            let mut image = Image { width: pt32(w), height: pt32(h), alt: part.art.text.clone(), src: super::hwp_form::art_picture(&part.art, size, &fill, &line), ..Default::default() };
            (obj.fill, obj.line) = (filled(part.fill), Some(line.look).filter(|l| *l != LineX::default()));
            obj.art = Some(part.art);
            fx.obj = some(obj);
            image.fx = fx;
            Inline::Image(image)
        }
        Kind::Group => {
            let mut shape = Shape { kind: "group".into(), width: pt32(w), height: pt32(h), ..Default::default() };
            // (What its parts' matrices say holds its turning and mirroring.)
            (fx.rotate, fx.flip_h, fx.flip_v) = (0.0, false, false);
            let (x0, y0) = if part.matrix == [0.0; 6] { (0.0, 0.0) } else { corner(&part) };
            for child in part.parts {
                let (x, y, cw, ch, angle, mirrored) = if child.kind == Kind::Group {
                    let (x, y) = corner(&child);
                    let far = reach(&child);
                    (x, y, far.0 - x, far.1 - y, 0.0, false)
                } else {
                    laid(&child)
                };
                let mut child = child;
                (child.angle, child.flip) = (angle, (false, mirrored));
                let mut one = inline(child, (cw, ch), files, "");
                let (px, py) = (pt32(x - x0), pt32(y - y0));
                match &mut one {
                    Inline::Image(i) => {
                        i.set_placement("front", "");
                        (i.x, i.y) = (px, py);
                    }
                    Inline::Shape(s) => s.place = Place::new("front", "", px, py, 0.0),
                    Inline::Equation { place, .. } => {
                        let fx = place.fx.take();
                        *place = Place { fx, ..Place::new("front", "", px, py, 0.0) };
                    }
                    _ => {}
                }
                shape.parts.push(one);
            }
            obj.own.clear();
            fx.obj = some(obj);
            shape.fx = fx;
            Inline::Shape(shape)
        }
        kind => {
            let mut geo = part.geo;
            geo.kind = match kind {
                Kind::Line => "line",
                Kind::Link => "link",
                Kind::Ellipse => "ellipse",
                Kind::Arc => "arc",
                Kind::Poly => "poly",
                Kind::Curve => "curve",
                _ => "rect",
            }
            .into();
            for p in &mut geo.pts {
                *p = p.map(pt);
            }
            geo.size = vec![pt(part.own.0), pt(part.own.1)];
            geo.d = path(kind, &geo);
            if kind == Kind::Rect || (kind == Kind::Ellipse && geo.d.is_empty()) {
                geo.pts.clear();
            }
            let mut shape = Shape { width: pt32(w), height: pt32(h), fill: part.color, ..Default::default() };
            if let Some(line) = part.line.filter(|l| l.look.kind != "none") {
                (shape.stroke, shape.stroke_width) = (line.color, pt32(line.width.max(10.0)));
                obj.line = Some(line.look).filter(|l| *l != LineX::default());
            }
            let mut fill = part.fill;
            if !part.fill_picture.is_empty() {
                match files(&part.fill_picture) {
                    Some(File::Data(bytes, file)) => {
                        if let Some((pw, ph)) = crate::util::image_size(&bytes) {
                            fill.size = vec![r2(f64::from(pw) * 0.75), r2(f64::from(ph) * 0.75)];
                        }
                        fill.src = shown(&bytes, &file).0;
                    }
                    _ => fill.kind.clear(),
                }
            }
            if fill.colors.len() >= 2 && shape.fill.is_empty() {
                shape.fill = fill.colors[0].clone();
            }
            (obj.fill, obj.cast) = (filled(fill), part.cast.filter(|c| c.kind != 0));
            if let Some(text) = part.text {
                let [l, r, t, b] = text.pad.map(|v| pt(v as f64));
                obj.pad = vec![t, r, b, l];
                obj.valign = ["", "middle", "bottom"][usize::from(text.valign.min(2))].into();
                obj.direction = text.direction.into();
                (shape.name, shape.next) = (crate::textflow::named(text.flow.0), crate::textflow::named(text.flow.1));
                shape.text = crate::drawx::plain(&text.blocks);
                shape.blocks = text.blocks;
                if shape.blocks.is_empty() {
                    shape.blocks.push(Block::para("p", ""));
                }
            }
            shape.kind = match kind {
                Kind::Line | Kind::Link => "line",
                Kind::Ellipse if geo.d.is_empty() => "ellipse",
                Kind::Rect if !shape.blocks.is_empty() && geo.round == 0 => "textbox",
                Kind::Rect if geo.round > 0 => "roundrect",
                Kind::Rect => "rect",
                _ => "freeform",
            }
            .into();
            obj.geo = Some(geo);
            fx.obj = some(obj);
            shape.fx = fx;
            Inline::Shape(shape)
        }
    }
}

fn chart(xml: &str) -> Option<Graphic> {
    (!xml.is_empty()).then(|| crate::graphics::chart_from_xml(xml)).flatten()
}

fn some(obj: ObjX) -> Option<Box<ObjX>> {
    (!obj.is_empty()).then(|| Box::new(obj))
}
fn filled(f: FillX) -> Option<FillX> {
    (f != FillX::default()).then_some(f)
}

/// The top left corner of what a group holds, and its bottom right one.
fn corner(group: &Part) -> (f64, f64) {
    let spots: Vec<(f64, f64)> = group.parts.iter().map(|p| if p.kind == Kind::Group { corner(p) } else { let l = laid(p); (l.0, l.1) }).collect();
    (spots.iter().map(|s| s.0).fold(f64::MAX, f64::min).min(1e9), spots.iter().map(|s| s.1).fold(f64::MAX, f64::min).min(1e9))
}
fn reach(group: &Part) -> (f64, f64) {
    let spots: Vec<(f64, f64)> = group.parts.iter().map(|p| if p.kind == Kind::Group { reach(p) } else { let l = laid(p); (l.0 + l.2, l.1 + l.3) }).collect();
    (spots.iter().map(|s| s.0).fold(f64::MIN, f64::max).max(-1e9), spots.iter().map(|s| s.1).fold(f64::MIN, f64::max).max(-1e9))
}

/// A place's wrap, side, offsets … in the model's words; `size`: of the object without its turning, `column`: the text's width (pt; 0: not known).
fn place(raw: &RawObject, size: (f64, f64), column: f64, fx: &mut ImageX) -> Place {
    let p = &raw.place;
    let mut obj = fx.obj.take().map(|b| *b).unwrap_or_default();
    (obj.overlap, obj.loose, obj.locked, obj.keep_size, obj.line_spacing) = (p.overlap && !p.as_char, !p.in_text && !p.as_char && p.rel_v == 2, raw.locked, raw.keep_size, raw.line_spacing && p.as_char);
    (obj.width_by, obj.height_by) = (raw.width_by.into(), raw.height_by.into());
    obj.side = if p.as_char { "" } else { ["", "left", "right", "largest"][usize::from(p.side.min(3))] }.into();
    // (4 and 5: along its outline and into it.)
    obj.contour = match p.wrap {
        4 if !p.as_char => "tight".into(),
        5 if !p.as_char => "through".into(),
        _ => String::new(),
    };
    let [l, r, t, b] = p.outer.map(|v| pt(v as f64));
    if [l, r, t, b].iter().any(|v| *v != 0.0) {
        obj.margins = vec![t, r, b, l];
    }
    let mut out = Place::default();
    if !p.as_char {
        // (The offsets are those of the room a turned one takes.)
        let turned = |whole: i64, own: f64| if fx.rotate % 180.0 != 0.0 && whole > 1 { (whole as f64 - own) / 2.0 } else { 0.0 };
        let (x, y) = (pt32(p.x as f64 + turned(p.width, size.0)), pt32(p.y as f64 + turned(p.height, size.1)));
        let wrap = match p.wrap {
            1 => "topBottom",
            2 => "behind",
            3 => "front",
            _ => "square",
        };
        let dist = r2((l + r + t + b) / 4.0) as f32;
        let by = |n: u8| ["page", "margin", "", ""][usize::from(n.min(3))];
        let aligned = |n: u8| ["", "center", "right", "inside", "outside"][usize::from(n.min(4))];
        (fx.rel_h, fx.rel_v) = (by(p.rel_h).into(), by(p.rel_v).into());
        obj.by_para = p.rel_h == 3;
        fx.align_h = aligned(p.align_h).into();
        fx.align_v = ["", "middle", "bottom", "inside", "outside"][usize::from(p.align_v.min(4))].into();
        if fx.rel_h.is_empty() && !fx.align_h.is_empty() && p.wrap >= 2 && p.wrap <= 3 {
            (fx.rel_h, obj.by_column) = ("margin".into(), true);
        }
        if fx.rel_v.is_empty() {
            fx.align_v.clear();
        }
        (fx.rel_x, fx.rel_y) = (if fx.rel_h.is_empty() { 0.0 } else { x }, if fx.rel_v.is_empty() { 0.0 } else { y });
        out = match wrap {
            "behind" | "front" => Place::new(wrap, "", x, y, dist),
            _ => {
                let width = size.0 / 100.0;
                let mut align = ["left", "center", "right", "left", "right"][usize::from(p.align_h.min(4))];
                let mut x = f64::from(x);
                if wrap == "square" && fx.rel_h.is_empty() && align != "right" {
                    // Nearer to the right edge: the text stands on its left.
                    let left = if align == "center" { (column - width) / 2.0 + x } else { x };
                    if column > 0.0 && left + width / 2.0 > column / 2.0 + 1.0 && left + width < column * 1.2 {
                        (align, x) = ("right", (column - left - width).max(0.0));
                    } else {
                        (align, x) = ("left", left);
                    }
                }
                // (Above its paragraph when the offset says so: over what stands there.)
                obj.at = vec![r2(x), f64::from(y)];
                if obj.at == [0.0, 0.0] || !fx.rel_v.is_empty() {
                    obj.at.clear();
                }
                Place::new(wrap, align, 0.0, 0.0, dist)
            }
        };
    } else {
        (fx.rel_h, fx.rel_v, fx.align_h, fx.align_v) = Default::default();
    }
    fx.order = p.z;
    fx.obj = some(obj);
    out
}

/// Puts an object into its paragraph, its caption above or under it.
pub fn object(mut raw: RawObject, column: f64, files: Files, out: &mut ParaOut) {
    let whole = (raw.place.width as f64, raw.place.height as f64);
    let part = std::mem::take(&mut raw.part);
    // (A picture or an embedded object that is not turned is as large as the room it takes: the size in its drawing may be an old one.)
    let plain = matches!(part.kind, Kind::Picture | Kind::Ole) && part.angle == 0.0 && raw.width_by.is_empty() && raw.height_by.is_empty() && whole.0 > 1.0 && whole.1 > 1.0;
    let size = if plain || matches!(part.kind, Kind::Group | Kind::Equation | Kind::Form) { whole } else { size_of(&part, whole) };
    let alt = raw.place.alt.replace("\r\n", "\n").replace('\r', "\n");
    let mut one = inline(part, size, files, &alt);
    let mut nothing = ImageX::default();
    let fx = match &mut one {
        Inline::Image(i) => &mut i.fx,
        Inline::Shape(s) => &mut s.fx,
        Inline::Equation { place, .. } => place.fx.as_deref_mut().unwrap_or(&mut nothing),
        _ => &mut nothing,
    };
    let spot = place(&raw, size, column, fx);
    // The caption: a paragraph of its own above or under the one the object is in; with one the text goes around, both in a box.
    let mut caption = Vec::new();
    if let Some(c) = raw.caption.take() {
        caption = c.blocks;
        for b in &mut caption {
            if let Block::Paragraph(p) = b {
                p.style = "caption".into();
            }
        }
        if !caption.is_empty() {
            let obj = fx.more();
            obj.cap = Some(CapX { side: ["left", "right", "top", ""][usize::from(c.side.min(3))].into(), width: pt(c.width as f64), gap: pt(c.gap as f64), wide: c.full, valign: ["", "middle", "bottom"][usize::from(c.valign.min(2))].into() });
            obj.number = match raw.number {
                1 => "picture",
                2 => "table",
                3 => "equation",
                _ => "none",
            }
            .into();
        }
    }
    let above = matches!(&one, Inline::Image(Image { fx, .. }) | Inline::Shape(Shape { fx, .. }) if fx.obj.as_ref().and_then(|o| o.cap.as_ref()).is_some_and(|c| c.side == "top"));
    let beside = matches!(&one, Inline::Image(Image { fx, .. }) | Inline::Shape(Shape { fx, .. }) if fx.obj.as_ref().and_then(|o| o.cap.as_ref()).is_some_and(|c| matches!(c.side.as_str(), "left" | "right")));
    if !caption.is_empty() && (beside || !matches!(spot.wrap.as_str(), "" | "topBottom")) {
        let gap = match &one {
            Inline::Image(Image { fx, .. }) | Inline::Shape(Shape { fx, .. }) => fx.obj.as_ref().and_then(|o| o.cap.as_ref()).map_or(0.0, |c| c.gap),
            _ => 0.0,
        };
        one = framed(one, spot, caption, above, gap);
        out.inlines.push(one);
        return;
    }
    match &mut one {
        Inline::Image(i) => {
            i.set_placement(&spot.wrap, &spot.align);
            (i.x, i.y, i.dist) = (spot.x, spot.y, spot.dist);
        }
        Inline::Shape(s) => s.place = spot,
        Inline::Equation { place, .. } => {
            let fx = place.fx.take();
            *place = Place { fx, ..spot };
        }
        _ => {}
    }
    if above {
        out.blocks.extend(caption);
        out.inlines.push(one);
    } else {
        out.inlines.push(one);
        let mut after = caption;
        after.append(&mut out.after);
        out.after = after;
    }
}

/// An object with its caption in a box without lines that stands where the object does.
fn framed(mut one: Inline, spot: Place, caption: Vec<Block>, above: bool, gap: f64) -> Inline {
    let (w, h, fx) = match &mut one {
        Inline::Image(i) => (i.width, i.height, &mut i.fx),
        Inline::Shape(s) => (s.width, s.height, &mut s.fx),
        _ => return one,
    };
    // What says the place goes to the box.
    let mut outer = ImageX { rel_h: std::mem::take(&mut fx.rel_h), rel_v: std::mem::take(&mut fx.rel_v), rel_x: std::mem::take(&mut fx.rel_x), rel_y: std::mem::take(&mut fx.rel_y), align_h: std::mem::take(&mut fx.align_h), align_v: std::mem::take(&mut fx.align_v), order: std::mem::take(&mut fx.order), ..Default::default() };
    let obj = fx.more();
    let cap = obj.cap.clone().filter(|c| matches!(c.side.as_str(), "left" | "right"));
    outer.obj = Some(Box::new(ObjX {
        frame: true,
        cap: cap.clone(),
        pad: vec![0.0; 4],
        contour: std::mem::take(&mut obj.contour),
        side: std::mem::take(&mut obj.side),
        margins: std::mem::take(&mut obj.margins),
        at: std::mem::take(&mut obj.at),
        by_para: std::mem::take(&mut obj.by_para),
        by_column: std::mem::take(&mut obj.by_column),
        overlap: std::mem::take(&mut obj.overlap),
        loose: std::mem::take(&mut obj.loose),
        ..Default::default()
    }));
    let lines: f32 = caption.iter().map(|b| if let Block::Paragraph(p) = b { (p.plain().chars().count() as f32 * 9.0 / w.max(20.0)).ceil().max(1.0) * 16.0 } else { 16.0 }).sum();
    let mut spot = spot;
    let own = Block::Paragraph(Paragraph { space_before: Some(0.0), space_after: Some(gap as f32), line_height: Some(1.0), ..Paragraph::styled("p", vec![one]) });
    let text = crate::drawx::plain(&caption);
    let mut blocks = caption;
    blocks.insert(if above { blocks.len() } else { 0 }, own);
    if above {
        spot.y -= lines;
    }
    let mut size = (w, crate::util::round2(h + lines + gap as f32));
    if let Some((left, wide, gap)) = outer.obj.as_deref().and_then(crate::drawx::beside) {
        size = (crate::util::round2(w + (wide + gap) as f32), h);
        if left {
            spot.x -= (wide + gap) as f32;
        }
    }
    Inline::Shape(Shape { kind: "textbox".into(), width: size.0, height: size.1, text, place: spot, fx: outer, blocks, ..Default::default() })
}
