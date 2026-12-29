//! A drawing: layers, blocks and entities. Lengths are in the drawing's unit, angles in radians.
use crate::geom::*;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::f64::consts::{PI, TAU};
use std::rc::Rc;

fn one() -> f64 {
    1.0
}
fn yes() -> bool {
    true
}
fn once() -> u32 {
    1
}

/// What an entity looks like; None: as its layer says.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Pen {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Millimetres on paper.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub name: String,
    pub color: String,
    pub width: f64,
    pub line: String,
    #[serde(default = "yes")]
    pub shown: bool,
    #[serde(default)]
    pub locked: bool,
    #[serde(default = "yes")]
    pub print: bool,
    /// Lines on it have no end and are never printed.
    #[serde(default)]
    pub construction: bool,
}
impl Layer {
    pub fn new(name: &str) -> Layer {
        Layer { name: name.into(), color: "#000000".into(), width: 0.25, line: "continuous".into(), shown: true, locked: false, print: true, construction: false }
    }
}

/// The kinds of line: name, dashes in millimetres (line, gap, line, gap …; 0 is a dot).
pub const LINES: [(&str, &[f64]); 22] = [
    ("continuous", &[]),
    ("dot", &[0.0, 1.5]), ("dot-tiny", &[0.0, 0.5]), ("dot-small", &[0.0, 0.75]), ("dot-large", &[0.0, 3.0]),
    ("dash", &[4.0, 2.0]), ("dash-tiny", &[1.0, 0.5]), ("dash-small", &[2.0, 1.0]), ("dash-large", &[8.0, 4.0]),
    ("dashdot", &[6.0, 1.5, 0.0, 1.5]), ("dashdot-tiny", &[2.0, 0.5, 0.0, 0.5]), ("dashdot-small", &[3.0, 0.75, 0.0, 0.75]), ("dashdot-large", &[12.0, 3.0, 0.0, 3.0]),
    ("divide", &[6.0, 1.5, 0.0, 1.5, 0.0, 1.5]), ("divide-tiny", &[2.0, 0.5, 0.0, 0.5, 0.0, 0.5]), ("divide-small", &[3.0, 0.75, 0.0, 0.75, 0.0, 0.75]), ("divide-large", &[12.0, 3.0, 0.0, 3.0, 0.0, 3.0]),
    ("center", &[12.0, 2.0, 3.0, 2.0]), ("center-tiny", &[4.0, 0.7, 1.0, 0.7]), ("center-small", &[6.0, 1.0, 1.5, 1.0]), ("center-large", &[24.0, 4.0, 6.0, 4.0]),
    ("border", &[6.0, 2.0, 6.0, 2.0, 0.0, 2.0]),
];
pub fn dashes(name: &str) -> &'static [f64] {
    LINES.iter().find(|l| l.0 == name).map_or(&[], |l| l.1)
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub p: P,
    /// Of the segment that begins here: 0 straight, 1 a half circle to the left-hand side.
    #[serde(default)]
    pub bulge: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Along {
    #[default]
    Left,
    Center,
    Right,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Up {
    #[default]
    Base,
    Bottom,
    Middle,
    Top,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Text {
    pub p: P,
    pub text: String,
    pub height: f64,
    #[serde(default)]
    pub angle: f64,
    #[serde(default)]
    pub along: Along,
    #[serde(default)]
    pub up: Up,
    /// Letters are this much wider than usual.
    #[serde(default = "one")]
    pub stretch: f64,
    #[serde(default = "one")]
    pub spacing: f64,
    #[serde(default)]
    pub font: String,
    /// Several lines, broken at this width (0: only where the text says).
    #[serde(default)]
    pub multi: bool,
    #[serde(default)]
    pub width: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "measure", rename_all = "lowercase")]
pub enum Measure {
    /// Along the line between both points.
    Aligned { a: P, b: P },
    /// Between both points, seen in one direction.
    Linear { a: P, b: P, angle: f64 },
    Radial { c: P, on: P },
    Diametric { a: P, b: P },
    /// From the arm c–a counter-clockwise to the arm c–b.
    Angular { c: P, a: P, b: P },
    ArcLength { c: P, r: f64, from: f64, sweep: f64 },
    /// How far a point is from the origin, in x or in y.
    Ordinate { o: P, a: P, x: bool },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Dim {
    #[serde(flatten)]
    pub measure: Measure,
    /// Where the dimension line passes.
    pub at: P,
    /// Empty: what is measured. `<>` stands for the measured value.
    #[serde(default)]
    pub text: String,
    /// One of the drawing's named looks; empty: the usual one.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub style: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Shape {
    Point { p: P },
    Line { a: P, b: P },
    Circle { c: P, r: f64 },
    /// `sweep` is signed: negative runs clockwise.
    Arc { c: P, r: f64, from: f64, sweep: f64 },
    Ellipse { c: P, major: P, ratio: f64, #[serde(default)] from: f64, sweep: f64 },
    Poly { nodes: Vec<Node>, #[serde(default)] closed: bool },
    Spline { degree: usize, points: Vec<P>, #[serde(default)] weights: Vec<f64>, #[serde(default)] knots: Vec<f64>, #[serde(default)] closed: bool },
    /// A smooth curve through points.
    Fit { points: Vec<P>, #[serde(default)] closed: bool },
    Text(Text),
    Dim(Dim),
    Leader { points: Vec<P>, #[serde(default)] text: String },
    /// Every loop is a closed chain of shapes; loops inside loops are holes.
    Hatch { loops: Vec<Vec<Shape>>, pattern: String, #[serde(default = "one")] scale: f64, #[serde(default)] angle: f64 },
    Solid { points: Vec<P> },
    Insert { block: String, p: P, #[serde(default = "one")] sx: f64, #[serde(default = "one")] sy: f64, #[serde(default)] angle: f64, #[serde(default = "once")] cols: u32, #[serde(default = "once")] rows: u32, #[serde(default)] dx: f64, #[serde(default)] dy: f64 },
    /// `u` and `v` are the edges of the picture; `data` is a data: address or a file name.
    Image { p: P, u: P, v: P, data: String, #[serde(default)] name: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entity {
    #[serde(default)]
    pub id: u32,
    #[serde(default)]
    pub layer: String,
    #[serde(flatten)]
    pub pen: Pen,
    pub shape: Shape,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Block {
    pub base: P,
    pub entities: Vec<Entity>,
    #[serde(default)]
    pub hidden: bool,
}

/// How dimensions look, in millimetres on paper (times `scale`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DimStyle {
    pub scale: f64,
    pub text: f64,
    pub arrow: f64,
    /// arrow, open, tick, dot
    pub head: String,
    /// From the point to the beginning of the extension line, and past the dimension line.
    pub gap: f64,
    pub past: f64,
    pub text_gap: f64,
    pub decimals: usize,
    pub trim_zeros: bool,
    /// decimal, engineering, architectural, fractional, scientific
    pub format: String,
    /// degrees, dms, radians, gradians
    pub angles: String,
    pub angle_decimals: usize,
    pub factor: f64,
    pub level_text: bool,
    pub prefix: String,
    pub suffix: String,
    pub plus: f64,
    pub minus: f64,
}
impl Default for DimStyle {
    fn default() -> Self {
        DimStyle { scale: 1.0, text: 2.5, arrow: 2.5, head: "arrow".into(), gap: 0.625, past: 1.25, text_gap: 0.625, decimals: 2, trim_zeros: true, format: "decimal".into(), angles: "degrees".into(), angle_decimals: 1, factor: 1.0, level_text: false, prefix: String::new(), suffix: String::new(), plus: 0.0, minus: 0.0 }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Paper {
    pub name: String,
    pub width: f64,
    pub height: f64,
    /// Units of the drawing for one millimetre on paper.
    pub scale: f64,
    pub origin: P,
    pub margins: [f64; 4],
    pub across: u32,
    pub down: u32,
}
impl Default for Paper {
    fn default() -> Self {
        Paper { name: "A4".into(), width: 297.0, height: 210.0, scale: 1.0, origin: P(0.0, 0.0), margins: [10.0; 4], across: 1, down: 1 }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Grid {
    pub x: f64,
    pub y: f64,
    /// Three directions 30° apart instead of a square net.
    pub isometric: bool,
}
impl Default for Grid {
    fn default() -> Self {
        Grid { x: 10.0, y: 10.0, isometric: false }
    }
}

pub const UNITS: [(&str, f64, i32); 12] = [("none", 1.0, 0), ("in", 25.4, 1), ("ft", 304.8, 2), ("mi", 1_609_344.0, 3), ("mm", 1.0, 4), ("cm", 10.0, 5), ("m", 1000.0, 6), ("km", 1e6, 7), ("mil", 0.0254, 9), ("yd", 914.4, 10), ("um", 1e-3, 13), ("dm", 100.0, 14)];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Doc {
    pub format: u32,
    pub unit: String,
    pub layers: Vec<Layer>,
    pub current: String,
    pub pen: Pen,
    pub blocks: BTreeMap<String, Rc<Block>>,
    /// Shared with the steps of undo: only what changes is copied.
    pub entities: Vec<Rc<Entity>>,
    pub dims: DimStyle,
    /// Other looks of dimensions by name, and the one new dimensions get; empty: `dims`.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub styles: BTreeMap<String, DimStyle>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub style: String,
    pub paper: Paper,
    pub grid: Grid,
    /// Points: dot, plus, cross, circle, square, tick; size in millimetres.
    pub point: String,
    pub point_size: f64,
    pub views: BTreeMap<String, [f64; 3]>,
    /// The user's own systems of coordinates: origin and direction of x in radians; and the one in use.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub frames: BTreeMap<String, [f64; 3]>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub frame: String,
    /// How its parts stand in space, for a model of it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pieces: Vec<crate::solids::Piece>,
    pub next: u32,
}
impl Default for Doc {
    fn default() -> Self {
        Doc { format: 1, unit: "mm".into(), layers: vec![Layer::new("0")], current: "0".into(), pen: Pen::default(), blocks: BTreeMap::new(), entities: vec![], dims: DimStyle::default(), styles: BTreeMap::new(), style: String::new(), paper: Paper::default(), grid: Grid::default(), point: "plus".into(), point_size: 2.0, views: BTreeMap::new(), frames: BTreeMap::new(), frame: String::new(), pieces: vec![], next: 1 }
    }
}

impl Doc {
    pub fn layer(&self, name: &str) -> Option<&Layer> {
        self.layers.iter().find(|l| l.name == name)
    }
    pub fn add(&mut self, mut e: Entity) -> u32 {
        e.id = self.next;
        self.next += 1;
        if e.layer.is_empty() {
            e.layer = self.current.clone();
        }
        self.entities.push(Rc::new(e));
        self.next - 1
    }
    /// A shape with the pen and the layer now in use.
    pub fn draw(&mut self, shape: Shape) -> u32 {
        let e = Entity { id: 0, layer: self.current.clone(), pen: self.pen.clone(), shape };
        self.add(e)
    }
    pub fn get(&self, id: u32) -> Option<&Entity> {
        self.entities.iter().find(|e| e.id == id).map(Rc::as_ref)
    }
    /// Seen, and so also what can be snapped to.
    pub fn visible(&self, e: &Entity) -> bool {
        self.layer(&e.layer).is_none_or(|l| l.shown) && !matches!(&e.shape, Shape::Insert { block, .. } if self.blocks.get(block).is_some_and(|b| b.hidden))
    }
    /// Seen and not locked: tools may change it.
    pub fn free(&self, e: &Entity) -> bool {
        self.visible(e) && self.layer(&e.layer).is_none_or(|l| !l.locked)
    }
    /// How a dimension looks.
    pub fn look(&self, d: &Dim) -> &DimStyle {
        self.styles.get(&d.style).unwrap_or(&self.dims)
    }
    /// The direction of x in the system of coordinates now in use.
    pub fn turn(&self) -> f64 {
        self.frames.get(&self.frame).map_or(0.0, |f| f[2])
    }
    /// From the coordinates in use to those of the drawing; None: they are the same.
    pub fn frame_map(&self) -> Option<Map> {
        self.frames.get(&self.frame).map(|f| Map::turn(P(0.0, 0.0), f[2]).then(&Map::shift(P(f[0], f[1]))))
    }
    /// A place of the drawing in the coordinates in use.
    pub fn local(&self, p: P) -> P {
        self.frames.get(&self.frame).map_or(p, |f| Map::turn(P(0.0, 0.0), -f[2]).dir(p - P(f[0], f[1])))
    }
    /// Millimetres of one unit of the drawing.
    pub fn unit_mm(&self) -> f64 {
        UNITS.iter().find(|u| u.0 == self.unit).map_or(1.0, |u| u.1)
    }
    pub fn bounds(&self) -> Bounds {
        let mut b = Bounds::default();
        self.entities.iter().filter(|e| self.visible(e) && !self.layer(&e.layer).is_some_and(|l| l.construction && matches!(e.shape, Shape::Line { .. }))).for_each(|e| b.join(&e.shape.bounds(self)));
        b
    }
    /// Puts right what a file may have wrong, so that nothing later has to ask.
    pub fn tidy(&mut self) {
        if self.layers.is_empty() {
            self.layers.push(Layer::new("0"));
        }
        if self.layer(&self.current).is_none() {
            self.current = self.layers[0].name.clone();
        }
        self.frames.retain(|_, f| f.iter().all(|v| v.is_finite()));
        if !self.frames.contains_key(&self.frame) { self.frame.clear() }
        if !self.styles.contains_key(&self.style) { self.style.clear() }
        // Drawings of earlier versions say "dashed", and looked as if their lines had no gaps.
        self.layers.iter_mut().filter(|l| l.line == "dashed").for_each(|l| l.line = "dash".into());
        let old = |e: &Rc<Entity>| e.pen.line.as_deref() == Some("dashed");
        self.entities.iter_mut().filter(|e| old(e)).for_each(|e| Rc::make_mut(e).pen.line = Some("dash".into()));
        let ok = |s: &Shape| s.sound();
        self.entities.retain(|e| ok(&e.shape));
        self.blocks.values_mut().for_each(|b| Rc::make_mut(b).entities.retain(|e| ok(&e.shape)));
        let used: std::collections::BTreeSet<String> = self.entities.iter().map(Rc::as_ref).chain(self.blocks.values().flat_map(|b| &b.entities)).map(|e| e.layer.clone()).filter(|l| !l.is_empty()).collect();
        for l in used {
            if self.layer(&l).is_none() {
                self.layers.push(Layer::new(&l));
            }
        }
        let first = self.layers[0].name.clone();
        let mut n = 1;
        for e in &mut self.entities {
            let e = Rc::make_mut(e);
            e.id = n;
            n += 1;
            if e.layer.is_empty() {
                e.layer = first.clone();
            }
        }
        self.next = n;
    }
    /// Whether block `outer` holds `inner`, directly or through others.
    pub fn block_holds(&self, outer: &str, inner: &str) -> bool {
        outer == inner || self.blocks.get(outer).is_some_and(|b| b.entities.iter().any(|e| matches!(&e.shape, Shape::Insert { block, .. } if block != outer && self.block_holds(block, inner))))
    }
}

/// The places of an insert: one map for each column and row.
pub fn places(shape: &Shape, base: P) -> Vec<Map> {
    let Shape::Insert { p, sx, sy, angle, cols, rows, dx, dy, .. } = shape else { return vec![] };
    let mut out = vec![];
    for r in 0..(*rows).clamp(1, 1000) {
        for c in 0..(*cols).clamp(1, 1000) {
            let step = Map::shift(P(f64::from(c) * dx, f64::from(r) * dy));
            out.push(Map::shift(-base).then(&Map::scale(P(0.0, 0.0), *sx, *sy)).then(&step).then(&Map::turn(P(0.0, 0.0), *angle)).then(&Map::shift(*p)));
        }
    }
    out
}

pub fn line(a: P, b: P) -> Shape {
    Shape::Line { a, b }
}
pub fn poly(points: impl IntoIterator<Item = P>, closed: bool) -> Shape {
    Shape::Poly { nodes: points.into_iter().map(|p| Node { p, bulge: 0.0 }).collect(), closed }
}
pub fn from_curve(c: &Curve) -> Shape {
    match c {
        Curve::Line(a, b) => line(*a, *b),
        Curve::Arc(o, r, s, w) if (w.abs() - TAU).abs() < 1e-9 => { let _ = s; Shape::Circle { c: *o, r: *r } }
        Curve::Arc(o, r, s, w) => Shape::Arc { c: *o, r: *r, from: norm(*s), sweep: *w },
        Curve::Ell(o, m, k, s, w) => Shape::Ellipse { c: *o, major: *m, ratio: *k, from: norm(*s), sweep: *w },
        Curve::Nurbs(n) => Shape::Spline { degree: n.degree, points: n.points.clone(), weights: if n.weights.iter().all(|w| (*w - n.weights[0]).abs() < 1e-12) { vec![] } else { n.weights.clone() }, knots: n.knots.clone(), closed: false },
    }
}
/// The bulge of an arc of this sweep.
pub fn bulge(sweep: f64) -> f64 {
    (sweep / 4.0).tan()
}
/// Straight and round curves in a row as one polyline; others are followed by short lines.
pub fn chain_to_poly(chain: &[Curve], closed: bool) -> Shape {
    let mut nodes = vec![];
    for c in chain {
        match c {
            Curve::Line(a, _) => nodes.push(Node { p: *a, bulge: 0.0 }),
            Curve::Arc(_, _, _, w) if w.abs() < TAU - 0.01 => nodes.push(Node { p: c.start(), bulge: bulge(*w) }),
            Curve::Arc(..) => nodes.extend([0.0, 0.5].map(|t| Node { p: c.at(t), bulge: 1.0 })),
            _ => { let mut f = c.flat(0.01); f.pop(); nodes.extend(f.into_iter().map(|p| Node { p, bulge: 0.0 })) }
        }
    }
    if let (false, Some(l)) = (closed, chain.last()) {
        nodes.push(Node { p: l.end(), bulge: 0.0 });
    }
    Shape::Poly { nodes, closed }
}

/// About how wide a line of text is, in letter heights.
pub fn text_width(t: &str) -> f64 {
    t.chars().map(|c| if c as u32 >= 0x1100 { 1.25 } else if "iljtfI.,:;'|! ()[]".contains(c) { 0.42 } else if c.is_uppercase() || "mw%@".contains(c) { 0.9 } else { 0.72 }).sum()
}
impl Text {
    pub fn new(p: P, text: &str, height: f64) -> Text {
        Text { p, text: text.into(), height, angle: 0.0, along: Along::Left, up: Up::Base, stretch: 1.0, spacing: 1.0, font: String::new(), multi: false, width: 0.0 }
    }
    /// The lines as they stand on the page.
    pub fn lines(&self) -> Vec<String> {
        if !self.multi {
            return vec![self.text.replace('\n', " ")];
        }
        let room = self.width / (self.height * self.stretch).max(1e-9);
        let mut out = vec![];
        for l in self.text.split('\n') {
            let mut now = String::new();
            for w in l.split_inclusive(' ') {
                if room > 0.0 && !now.is_empty() && text_width(&now) + text_width(w.trim_end()) > room {
                    out.push(std::mem::take(&mut now).trim_end().to_string());
                }
                now.push_str(w);
            }
            out.push(now.trim_end().to_string());
        }
        out
    }
    pub fn step(&self) -> f64 {
        self.height * 1.6 * self.spacing
    }
    /// The base line of the first line, before turning: how far it is above or below `p`.
    pub fn first(&self) -> f64 {
        let rest = (self.lines().len() - 1) as f64 * self.step();
        match self.up {
            Up::Base => 0.0,
            Up::Top => -self.height,
            Up::Middle => (rest - self.height) / 2.0,
            Up::Bottom => rest + self.height * 0.25,
        }
    }
    pub fn corners(&self) -> [P; 4] {
        let l = self.lines();
        let w = l.iter().map(|t| text_width(t)).fold(0.0, f64::max) * self.height * self.stretch;
        let x = match self.along { Along::Left => 0.0, Along::Center => -w / 2.0, Along::Right => -w };
        let top = self.first() + self.height;
        let low = self.first() - (l.len() - 1) as f64 * self.step() - self.height * 0.25;
        let m = Map::turn(P(0.0, 0.0), self.angle).then(&Map::shift(self.p));
        [P(x, low), P(x + w, low), P(x + w, top), P(x, top)].map(|p| m.at(p))
    }
}

/// What a dimension is made of.
#[derive(Default)]
pub struct DimParts {
    pub curves: Vec<Curve>,
    pub filled: Vec<Vec<P>>,
    pub text: Option<Text>,
}

impl Shape {
    pub fn sound(&self) -> bool {
        match self {
            Shape::Point { p } => p.finite(),
            Shape::Line { a, b } => a.finite() && b.finite() && a.dist(*b) > EPS,
            Shape::Circle { c, r } => c.finite() && r.is_finite() && *r > EPS,
            Shape::Arc { c, r, from, sweep } => c.finite() && r.is_finite() && *r > EPS && from.is_finite() && sweep.is_finite() && sweep.abs() > 1e-9,
            Shape::Ellipse { c, major, ratio, from, sweep } => c.finite() && major.finite() && major.len() > EPS && ratio.is_finite() && *ratio > 1e-9 && from.is_finite() && sweep.is_finite() && sweep.abs() > 1e-9,
            Shape::Poly { nodes, .. } => nodes.len() > 1 && nodes.iter().all(|n| n.p.finite() && n.bulge.is_finite()),
            Shape::Spline { points, .. } | Shape::Fit { points, .. } | Shape::Leader { points, .. } => points.len() > 1 && points.iter().all(|p| p.finite()),
            Shape::Text(t) => t.p.finite() && t.height.is_finite() && t.height > 0.0 && t.angle.is_finite(),
            Shape::Dim(d) => d.at.finite(),
            Shape::Hatch { loops, scale, angle, .. } => !loops.is_empty() && scale.is_finite() && *scale > 0.0 && angle.is_finite() && loops.iter().flatten().all(Shape::sound),
            Shape::Solid { points } => points.len() > 2 && points.iter().all(|p| p.finite()),
            Shape::Insert { p, sx, sy, angle, .. } => p.finite() && sx.is_finite() && sy.is_finite() && *sx != 0.0 && *sy != 0.0 && angle.is_finite(),
            Shape::Image { p, u, v, .. } => p.finite() && u.finite() && v.finite(),
        }
    }
    pub fn name(&self) -> &'static str {
        match self {
            Shape::Point { .. } => "point",
            Shape::Line { .. } => "line",
            Shape::Circle { .. } => "circle",
            Shape::Arc { .. } => "arc",
            Shape::Ellipse { .. } => "ellipse",
            Shape::Poly { .. } => "poly",
            Shape::Spline { .. } => "spline",
            Shape::Fit { .. } => "fit",
            Shape::Text(_) => "text",
            Shape::Dim(_) => "dim",
            Shape::Leader { .. } => "leader",
            Shape::Hatch { .. } => "hatch",
            Shape::Solid { .. } => "solid",
            Shape::Insert { .. } => "insert",
            Shape::Image { .. } => "image",
        }
    }
    /// The curves of shapes that are made of curves; nothing for the others.
    pub fn curves(&self) -> Vec<Curve> {
        match self {
            Shape::Line { a, b } => vec![Curve::Line(*a, *b)],
            Shape::Circle { c, r } => vec![Curve::Arc(*c, *r, 0.0, TAU)],
            Shape::Arc { c, r, from, sweep } => vec![Curve::Arc(*c, *r, *from, *sweep)],
            Shape::Ellipse { c, major, ratio, from, sweep } => vec![Curve::Ell(*c, *major, *ratio, *from, *sweep)],
            Shape::Poly { nodes, closed } => {
                let n = nodes.len();
                (0..if *closed { n } else { n.saturating_sub(1) }).map(|i| (nodes[i], nodes[(i + 1) % n].p)).filter(|(a, b)| a.p.dist(*b) > EPS).map(|(a, b)| bulged(a.p, b, a.bulge)).collect()
            }
            Shape::Spline { degree, points, weights, knots, closed } => {
                let made = Nurbs::new(*degree, points.clone(), weights.clone(), knots.clone());
                let degree = (*degree).clamp(1, points.len().saturating_sub(1).max(1));
                made.or_else(|| if *closed { Nurbs::periodic(degree, points) } else { Nurbs::clamped(degree, points.clone()) }).map(|n| vec![Curve::Nurbs(n)]).unwrap_or_default()
            }
            Shape::Fit { points, closed } => if points.len() == 2 { vec![Curve::Line(points[0], points[1])] } else { bezier_chain(&through(points, *closed)).map(|n| vec![Curve::Nurbs(n)]).unwrap_or_default() },
            Shape::Leader { points, .. } => points.windows(2).map(|w| Curve::Line(w[0], w[1])).collect(),
            Shape::Solid { points } => (0..points.len()).map(|i| Curve::Line(points[i], points[(i + 1) % points.len()])).collect(),
            _ => vec![],
        }
    }
    /// Everything that is drawn as a line: curves, and what dimensions, hatches, inserts and pictures show.
    pub fn strokes(&self, doc: &Doc) -> Vec<Curve> {
        self.strokes_in(doc, 0)
    }
    fn strokes_in(&self, doc: &Doc, depth: usize) -> Vec<Curve> {
        match self {
            Shape::Dim(d) => { let p = d.parts(doc.look(d), doc); let mut c = p.curves; if let Some(t) = p.text { c.extend(frame(&t.corners())) } c }
            Shape::Text(t) => frame(&t.corners()),
            Shape::Hatch { loops, .. } => loops.iter().flatten().flat_map(Shape::curves).collect(),
            Shape::Image { p, u, v, .. } => frame(&[*p, *p + *u, *p + *u + *v, *p + *v]),
            Shape::Insert { block, .. } if depth < 12 => doc.blocks.get(block).map_or(vec![], |b| {
                let inner: Vec<Curve> = b.entities.iter().flat_map(|e| e.shape.strokes_in(doc, depth + 1)).collect();
                places(self, b.base).iter().flat_map(|m| inner.iter().map(|c| c.moved(m)).collect::<Vec<_>>()).collect()
            }),
            s => s.curves(),
        }
    }
    pub fn bounds(&self, doc: &Doc) -> Bounds {
        let mut b = Bounds::default();
        if let Shape::Point { p } = self {
            b.add(*p);
        }
        if let Shape::Insert { p, .. } = self {
            b.add(*p);
        }
        self.strokes(doc).iter().for_each(|c| b.join(&c.bounds()));
        b
    }
    /// How far a point is from what is seen of the shape.
    pub fn distance(&self, doc: &Doc, p: P) -> f64 {
        match self {
            Shape::Point { p: q } => p.dist(*q),
            Shape::Text(t) if inside(&[t.corners().to_vec()], p) => 0.0,
            Shape::Image { p: o, u, v, .. } if inside(&[vec![*o, *o + *u, *o + *u + *v, *o + *v]], p) => 0.0,
            Shape::Hatch { .. } => { let l = self.flat_loops(0.1); if inside(&l, p) { 0.0 } else { f64::INFINITY } }
            Shape::Solid { points } if inside(std::slice::from_ref(points), p) => 0.0,
            _ => self.strokes(doc).iter().map(|c| c.distance(p)).fold(f64::INFINITY, f64::min),
        }
    }
    pub fn flat_loops(&self, tol: f64) -> Vec<Vec<P>> {
        let Shape::Hatch { loops, .. } = self else { return vec![] };
        loops.iter().map(|l| flat_chain(&l.iter().flat_map(Shape::curves).collect::<Vec<_>>(), tol)).collect()
    }
    /// The points by which a shape can be taken and changed.
    pub fn grips(&self) -> Vec<P> {
        match self {
            Shape::Point { p } => vec![*p],
            Shape::Line { a, b } => vec![*a, a.mid(*b), *b],
            Shape::Circle { c, r } => vec![*c, *c + P(*r, 0.0), *c + P(0.0, *r), *c - P(*r, 0.0), *c - P(0.0, *r)],
            Shape::Arc { c, .. } => { let k = &self.curves()[0]; vec![k.start(), k.at(0.5), k.end(), *c] }
            Shape::Ellipse { c, major, ratio, .. } => vec![*c, *c + *major, *c - *major, *c + major.left() * *ratio, *c - major.left() * *ratio],
            Shape::Poly { nodes, .. } => nodes.iter().map(|n| n.p).collect(),
            Shape::Spline { points, .. } | Shape::Fit { points, .. } | Shape::Leader { points, .. } | Shape::Solid { points } => points.clone(),
            Shape::Text(t) => vec![t.p],
            Shape::Dim(d) => { let mut g = d.measure.points(); g.push(d.at); g }
            Shape::Hatch { .. } => vec![],
            Shape::Insert { p, .. } => vec![*p],
            Shape::Image { p, u, v, .. } => vec![*p, *p + *u, *p + *u + *v, *p + *v],
        }
    }
    /// The shape after one of its grips was taken somewhere else.
    pub fn with_grip(&self, i: usize, to: P) -> Shape {
        let mut s = self.clone();
        match &mut s {
            Shape::Point { p } | Shape::Insert { p, .. } => *p = to,
            Shape::Line { a, b } => match i { 0 => *a = to, 2 => *b = to, _ => { let d = to - a.mid(*b); *a = *a + d; *b = *b + d } },
            Shape::Circle { c, r } => if i == 0 { *c = to } else { *r = c.dist(to) },
            Shape::Arc { c, .. } => {
                let k = &self.curves()[0];
                if i == 3 { *c = to } else { let mut q = [k.start(), k.at(0.5), k.end()]; q[i.min(2)] = to; if let Some(n) = arc3(q[0], q[1], q[2]) { return from_curve(&n) } }
            }
            Shape::Ellipse { c, major, ratio, .. } => match i {
                0 => *c = to,
                1 | 2 => { let minor = major.len() * *ratio; *major = if i == 1 { to - *c } else { *c - to }; *ratio = minor / major.len().max(EPS) }
                _ => *ratio = (to - *c).cross(major.unit()).abs().max(EPS) / major.len(),
            },
            Shape::Poly { nodes, .. } => if let Some(n) = nodes.get_mut(i) { n.p = to },
            Shape::Spline { points, .. } | Shape::Fit { points, .. } | Shape::Leader { points, .. } | Shape::Solid { points } => if let Some(p) = points.get_mut(i) { *p = to },
            Shape::Text(t) => t.p = to,
            Shape::Dim(d) => { let n = d.measure.points().len(); if i < n { d.measure.set_point(i, to) } else { d.at = to } }
            Shape::Hatch { .. } => {}
            Shape::Image { p, u, v, .. } => {
                // The picture keeps its proportions; the opposite corner stays.
                let far = [*u + *v, *v, P(0.0, 0.0), *u][i % 4] + *p;
                let old = [*p, *p + *u, *p + *u + *v, *p + *v][i % 4];
                let k = (to - far).dot(old - far) / (old - far).dot(old - far).max(EPS);
                if k > 1e-6 { *p = far + (*p - far) * k; *u = *u * k; *v = *v * k }
            }
        }
        if s.sound() { s } else { self.clone() }
    }
    pub fn moved(&self, m: &Map) -> Shape {
        let k = m.det().abs().sqrt();
        let turn = |a: f64| m.dir(P::polar(1.0, a)).angle();
        let all = |v: &[P]| v.iter().map(|p| m.at(*p)).collect::<Vec<_>>();
        match self {
            Shape::Point { p } => Shape::Point { p: m.at(*p) },
            Shape::Circle { .. } | Shape::Arc { .. } | Shape::Ellipse { .. } | Shape::Line { .. } => from_curve(&self.curves()[0].moved(m)),
            Shape::Poly { nodes, closed } => {
                if m.uniform().is_none() && nodes.iter().any(|n| n.bulge != 0.0) {
                    // Arcs become ellipses, which a polyline cannot hold: follow them closely.
                    let c: Vec<Curve> = self.curves().iter().map(|c| c.moved(m)).collect();
                    return chain_to_poly(&c, *closed);
                }
                Shape::Poly { nodes: nodes.iter().map(|n| Node { p: m.at(n.p), bulge: if m.flips() { -n.bulge } else { n.bulge } }).collect(), closed: *closed }
            }
            Shape::Spline { degree, points, weights, knots, closed } => Shape::Spline { degree: *degree, points: all(points), weights: weights.clone(), knots: knots.clone(), closed: *closed },
            Shape::Fit { points, closed } => Shape::Fit { points: all(points), closed: *closed },
            Shape::Leader { points, text } => Shape::Leader { points: all(points), text: text.clone() },
            Shape::Solid { points } => Shape::Solid { points: all(points) },
            Shape::Text(t) => {
                let mut t = t.clone();
                t.p = m.at(t.p);
                // A mirrored text stays readable: it swaps its sides instead.
                if m.flips() {
                    let a = turn(t.angle);
                    let over = norm(a) > PI / 2.0 + 1e-9 && norm(a) < 1.5 * PI + 1e-9;
                    t.angle = if over { norm(a + PI) } else { norm(a) };
                    if over {
                        t.along = match t.along { Along::Left => Along::Right, Along::Right => Along::Left, c => c };
                    } else {
                        t.up = match t.up { Up::Base | Up::Bottom => Up::Top, Up::Top => Up::Bottom, u => u };
                    }
                } else {
                    t.angle = norm(turn(t.angle));
                }
                t.height *= k;
                t.width *= k;
                Shape::Text(t)
            }
            Shape::Dim(d) => Shape::Dim(Dim { measure: d.measure.moved(m), at: m.at(d.at), text: d.text.clone(), style: d.style.clone() }),
            Shape::Hatch { loops, pattern, scale, angle } => Shape::Hatch { loops: loops.iter().map(|l| l.iter().map(|s| s.moved(m)).collect()).collect(), pattern: pattern.clone(), scale: scale * k, angle: norm(turn(*angle)) },
            Shape::Insert { block, p, sx, sy, angle, cols, rows, dx, dy } => {
                let (x, y) = (m.dir(P::polar(*sx, *angle)), m.dir(P::polar(*sy, *angle).left()));
                let (dir_x, dir_y) = (m.dir(P::polar(1.0, *angle)), m.dir(P::polar(1.0, *angle).left()));
                let mirrored = m.flips();
                let angle = dir_x.angle();
                let _ = (x, y);
                Shape::Insert { block: block.clone(), p: m.at(*p), sx: sx * dir_x.len(), sy: sy * dir_y.len() * if mirrored { -1.0 } else { 1.0 }, angle: norm(angle), cols: *cols, rows: *rows, dx: dx * dir_x.len(), dy: dy * dir_y.len() * if mirrored { -1.0 } else { 1.0 } }
            }
            Shape::Image { p, u, v, data, name } => Shape::Image { p: m.at(*p), u: m.dir(*u), v: m.dir(*v), data: data.clone(), name: name.clone() },
        }
    }
    /// The same shape, run through the other way.
    pub fn reverted(&self) -> Shape {
        match self {
            Shape::Line { .. } | Shape::Arc { .. } | Shape::Ellipse { .. } => from_curve(&self.curves()[0].reversed()),
            Shape::Poly { nodes, closed } => {
                let n = nodes.len();
                let mut out: Vec<Node> = (0..n).rev().map(|i| Node { p: nodes[i].p, bulge: -nodes[(i + n - 1) % n].bulge }).collect();
                if !closed { if let Some(l) = out.last_mut() { l.bulge = 0.0 } }
                Shape::Poly { nodes: out, closed: *closed }
            }
            Shape::Spline { closed: false, .. } => match &self.curves()[..] { [c] => from_curve(&c.reversed()), _ => self.clone() },
            Shape::Fit { points, closed } => Shape::Fit { points: points.iter().rev().copied().collect(), closed: *closed },
            Shape::Leader { points, text } => Shape::Leader { points: points.iter().rev().copied().collect(), text: text.clone() },
            s => s.clone(),
        }
    }
}

fn frame(c: &[P; 4]) -> Vec<Curve> {
    (0..4).map(|i| Curve::Line(c[i], c[(i + 1) % 4])).collect()
}
pub fn flat_chain(c: &[Curve], tol: f64) -> Vec<P> {
    let mut out: Vec<P> = vec![];
    for k in c {
        for p in k.flat(tol) {
            if out.last().is_none_or(|l| l.dist(p) > 1e-9) {
                out.push(p);
            }
        }
    }
    if out.len() > 2 && out[0].dist(out[out.len() - 1]) < 1e-6 {
        out.pop();
    }
    out
}

/// Sorts curves into chains, turning them where needed. Each chain says whether it is closed.
pub fn chains(mut rest: Vec<Curve>, tol: f64) -> Vec<(Vec<Curve>, bool)> {
    let mut out = vec![];
    while !rest.is_empty() {
        let first = rest.remove(0);
        if first.closed() {
            out.push((vec![first], true));
            continue;
        }
        let mut chain = vec![first];
        loop {
            let (s, e) = (chain[0].start(), chain[chain.len() - 1].end());
            if chain.len() > 1 && s.dist(e) <= tol {
                break;
            }
            if let Some(i) = rest.iter().position(|c| !c.closed() && (c.start().dist(e) <= tol || c.end().dist(e) <= tol)) {
                let c = rest.remove(i);
                chain.push(if c.start().dist(e) <= tol { c } else { c.reversed() });
            } else if let Some(i) = rest.iter().position(|c| !c.closed() && (c.start().dist(s) <= tol || c.end().dist(s) <= tol)) {
                let c = rest.remove(i);
                chain.insert(0, if c.end().dist(s) <= tol { c } else { c.reversed() });
            } else {
                break;
            }
        }
        let closed = chain.len() > 1 && chain[0].start().dist(chain[chain.len() - 1].end()) <= tol;
        out.push((chain, closed));
    }
    out
}

impl Measure {
    pub fn points(&self) -> Vec<P> {
        match self {
            Measure::Aligned { a, b } | Measure::Linear { a, b, .. } | Measure::Diametric { a, b } => vec![*a, *b],
            Measure::Radial { c, on } => vec![*c, *on],
            Measure::Angular { c, a, b } => vec![*c, *a, *b],
            Measure::ArcLength { c, .. } => vec![*c],
            Measure::Ordinate { o, a, .. } => vec![*o, *a],
        }
    }
    fn set_point(&mut self, i: usize, to: P) {
        let slots: Vec<&mut P> = match self {
            Measure::Aligned { a, b } | Measure::Linear { a, b, .. } | Measure::Diametric { a, b } => vec![a, b],
            Measure::Radial { c, on } => vec![c, on],
            Measure::Angular { c, a, b } => vec![c, a, b],
            Measure::ArcLength { c, .. } => vec![c],
            Measure::Ordinate { o, a, .. } => vec![o, a],
        };
        if let Some(p) = slots.into_iter().nth(i) {
            *p = to;
        }
    }
    fn moved(&self, m: &Map) -> Measure {
        let mut out = self.clone();
        for (i, p) in self.points().into_iter().enumerate() {
            out.set_point(i, m.at(p));
        }
        match &mut out {
            Measure::Linear { angle, .. } => *angle = m.dir(P::polar(1.0, *angle)).angle(),
            // Mirrored, the arms change places: the angle is still counter-clockwise.
            Measure::Angular { a, b, .. } if m.flips() => std::mem::swap(a, b),
            Measure::ArcLength { r, from, sweep, .. } => {
                *r *= m.det().abs().sqrt();
                *from = m.dir(P::polar(1.0, *from)).angle();
                if m.flips() { *sweep = -*sweep }
            }
            _ => {}
        }
        out
    }
    /// The value; an angle in radians when the second is true.
    pub fn value(&self) -> (f64, bool) {
        match self {
            Measure::Aligned { a, b } | Measure::Diametric { a, b } => (a.dist(*b), false),
            Measure::Linear { a, b, angle } => ((*b - *a).dot(P::polar(1.0, *angle)).abs(), false),
            Measure::Radial { c, on } => (c.dist(*on), false),
            Measure::Angular { c, a, b } => (norm((*b - *c).angle() - (*a - *c).angle()), true),
            Measure::ArcLength { r, sweep, .. } => ((r * sweep).abs(), false),
            Measure::Ordinate { o, a, x } => (if *x { a.0 - o.0 } else { a.1 - o.1 }, false),
        }
    }
}

fn decimals(v: f64, n: usize, trim: bool) -> String {
    let s = format!("{v:.n$}");
    let s = if trim && s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s };
    if s.trim_start_matches('-').chars().all(|c| c == '0' || c == '.') { s.trim_start_matches('-').to_string() } else { s }
}
fn fraction(v: f64, places: usize) -> String {
    let parts = 1u64 << places.min(8);
    let all = (v.abs() * parts as f64).round() as u64;
    let (whole, mut top, mut low) = (all / parts, all % parts, parts);
    while top > 0 && top % 2 == 0 {
        top /= 2;
        low /= 2;
    }
    let sign = if v < 0.0 && all > 0 { "-" } else { "" };
    match (whole, top) {
        (w, 0) => format!("{sign}{w}"),
        (0, t) => format!("{sign}{t}/{low}"),
        (w, t) => format!("{sign}{w} {t}/{low}"),
    }
}
/// A length in the drawing's way of writing. Feet and inches count units as inches.
pub fn write_length(v: f64, s: &DimStyle) -> String {
    let feet = |rest: &dyn Fn(f64) -> String| { let f = (v.abs() / 12.0 + 1e-9).floor(); format!("{}{}'-{}\"", if v < 0.0 { "-" } else { "" }, f, rest((v.abs() - f * 12.0).max(0.0))) };
    match s.format.as_str() {
        "scientific" => format!("{v:.*E}", s.decimals),
        "engineering" => feet(&|i| decimals(i, s.decimals, s.trim_zeros)),
        "architectural" => feet(&|i| fraction(i, s.decimals)),
        "fractional" => fraction(v, s.decimals),
        _ => decimals(v, s.decimals, s.trim_zeros),
    }
}
pub fn write_angle(a: f64, s: &DimStyle) -> String {
    let n = s.angle_decimals;
    match s.angles.as_str() {
        "radians" => format!("{}r", decimals(a, n.max(2), s.trim_zeros)),
        "gradians" => format!("{}g", decimals(a * 200.0 / PI, n, s.trim_zeros)),
        "dms" => { let t = (a.to_degrees() * 3600.0).round() as i64; format!("{}°{}'{}\"", t / 3600, t / 60 % 60, t % 60) }
        _ => format!("{}°", decimals(a.to_degrees(), n, s.trim_zeros)),
    }
}

impl Dim {
    pub fn label(&self, s: &DimStyle) -> String {
        let (v, angle) = self.measure.value();
        let mark = match self.measure { Measure::Radial { .. } => "R", Measure::Diametric { .. } => "⌀", Measure::ArcLength { .. } => "⌒", _ => "" };
        let mut t = if angle { write_angle(v, s) } else { format!("{}{mark}{}{}", s.prefix, write_length(v * s.factor, s), s.suffix) };
        if !angle && (s.plus != 0.0 || s.minus != 0.0) {
            let w = |x: f64| write_length(x, s);
            t += &if s.plus == s.minus { format!(" ±{}", w(s.plus)) } else { format!(" +{}/−{}", w(s.plus), w(s.minus)) };
        }
        if self.text.is_empty() { t } else { self.text.replace("<>", &t) }
    }
    pub fn parts(&self, s: &DimStyle, doc: &Doc) -> DimParts {
        // Paper sizes in units of the drawing.
        let k = s.scale / doc.unit_mm();
        let (arrow, gap, past, h) = (s.arrow * k, s.gap * k, s.past * k, s.text * k);
        let mut out = DimParts::default();
        let label = self.label(s);
        let wide = text_width(&label) * h;
        let head = |out: &mut DimParts, tip: P, dir: P| {
            let (u, n) = (dir.unit(), dir.unit().left());
            match s.head.as_str() {
                "tick" => { let d = (u + n) * (arrow * 0.5); out.curves.push(Curve::Line(tip - d, tip + d)) }
                "dot" => out.filled.push((0..16).map(|i| tip + P::polar(arrow * 0.2, f64::from(i) * TAU / 16.0)).collect()),
                "open" => for q in [1.0, -1.0] { out.curves.push(Curve::Line(tip, tip - u * arrow + n * (arrow * 0.27 * q))) },
                _ => out.filled.push(vec![tip, tip - u * arrow + n * (arrow / 6.0), tip - u * arrow - n * (arrow / 6.0)]),
            }
        };
        let write = |out: &mut DimParts, p: P, a: f64| {
            // Readable from below and from the right.
            let a = norm(a);
            let a = if s.level_text { 0.0 } else if a > PI / 2.0 + 1e-6 && a <= 1.5 * PI + 1e-6 { a - PI } else { a };
            let up = P::polar(1.0, a).left() * if s.level_text { 0.0 } else { s.text_gap * k };
            out.text = Some(Text { along: Along::Center, up: if s.level_text { Up::Middle } else { Up::Base }, angle: norm(a), ..Text::new(p + up, &label, h) });
        };
        match &self.measure {
            Measure::Aligned { .. } | Measure::Linear { .. } => {
                let (a, b, u) = match self.measure { Measure::Aligned { a, b } => (a, b, (b - a).unit()), Measure::Linear { a, b, angle } => (a, b, P::polar(1.0, angle)), _ => unreachable!() };
                let on = |p: P| self.at + u * (p - self.at).dot(u);
                let (pa, pb) = (on(a), on(b));
                for (p, q) in [(a, pa), (b, pb)] {
                    let d = (q - p).unit();
                    if p.dist(q) > gap {
                        out.curves.push(Curve::Line(p + d * gap, q + d * past));
                    }
                }
                let l = pa.dist(pb);
                let d = (pb - pa).unit();
                if l > 2.6 * arrow {
                    out.curves.push(Curve::Line(pa, pb));
                    head(&mut out, pa, -d);
                    head(&mut out, pb, d);
                } else {
                    // Too narrow: the arrows come from outside.
                    out.curves.push(Curve::Line(pa - d * (2.0 * arrow), pb + d * (2.0 * arrow)));
                    head(&mut out, pa, d);
                    head(&mut out, pb, -d);
                }
                let beside = l > 0.0 && wide > l;
                let p = if beside { pb + d * (2.2 * arrow + wide / 2.0) } else { pa.mid(pb) };
                if beside {
                    out.curves.push(Curve::Line(pb, pb + d * (2.2 * arrow + wide)));
                }
                write(&mut out, p, u.angle());
            }
            Measure::Radial { c, on } => {
                let r = c.dist(*on);
                let d = (self.at - *c).unit();
                let tip = *c + d * r;
                let outside = self.at.dist(*c) > r;
                let end = if outside { self.at } else { *c };
                out.curves.push(Curve::Line(end, tip));
                head(&mut out, tip, if outside { -d } else { d });
                let p = if outside { let past = self.at + d * wide; out.curves.push(Curve::Line(self.at, past)); self.at.mid(past) } else { c.mid(tip) };
                write(&mut out, p, d.angle());
            }
            Measure::Diametric { a, b } => {
                let c = a.mid(*b);
                let r = a.dist(*b) / 2.0;
                let d = (self.at - c).unit();
                let (pa, pb) = (c - d * r, c + d * r);
                out.curves.push(Curve::Line(pa, pb));
                head(&mut out, pa, -d);
                head(&mut out, pb, d);
                let mut p = c;
                if self.at.dist(c) > r {
                    let far = self.at + d * wide;
                    out.curves.push(Curve::Line(pb, far));
                    p = self.at.mid(far);
                }
                write(&mut out, p, d.angle());
            }
            Measure::Angular { c, a, b } => {
                let r = self.at.dist(*c);
                let from = (*a - *c).angle();
                let sweep = norm((*b - *c).angle() - from);
                for p in [a, b] {
                    let d = (*p - *c).unit();
                    if r > p.dist(*c) {
                        out.curves.push(Curve::Line(*p + d * gap, *c + d * (r + past)));
                    }
                }
                round(&mut out, *c, r, from, sweep, arrow, &head);
                let m = from + sweep / 2.0;
                write(&mut out, *c + P::polar(r, m), m - PI / 2.0);
            }
            Measure::ArcLength { c, r, from, sweep } => {
                let (from, sweep) = if *sweep < 0.0 { (from + sweep, -sweep) } else { (*from, *sweep) };
                let q = self.at.dist(*c);
                for t in [from, from + sweep] {
                    let d = P::polar(1.0, t);
                    let s = if q > *r { 1.0 } else { -1.0 };
                    out.curves.push(Curve::Line(*c + d * (r + gap * s), *c + d * (q + past * s)));
                }
                round(&mut out, *c, q, from, sweep, arrow, &head);
                let m = from + sweep / 2.0;
                write(&mut out, *c + P::polar(q, m), m - PI / 2.0);
            }
            Measure::Ordinate { a, x, .. } => {
                let d = (self.at - *a).unit();
                out.curves.push(Curve::Line(*a + d * gap, self.at));
                let out_dir = if *x { P(0.0, if self.at.1 >= a.1 { 1.0 } else { -1.0 }) } else { P(if self.at.0 >= a.0 { 1.0 } else { -1.0 }, 0.0) };
                write(&mut out, self.at + out_dir * (wide / 2.0 + gap), out_dir.angle());
                if let Some(t) = &mut out.text { t.up = Up::Middle }
            }
        }
        out
    }
}
fn round(out: &mut DimParts, c: P, r: f64, from: f64, sweep: f64, arrow: f64, head: &dyn Fn(&mut DimParts, P, P)) {
    let l = r * sweep;
    let (a, b) = (c + P::polar(r, from), c + P::polar(r, from + sweep));
    let (ta, tb) = (P::polar(1.0, from).left(), P::polar(1.0, from + sweep).left());
    // The arrow follows the chord of the arc it covers.
    let lean = (arrow / (2.0 * r.max(EPS))).min(0.5);
    let bend = |d: P, a: f64| Map::turn(P(0.0, 0.0), a).dir(d);
    if l > 2.6 * arrow {
        out.curves.push(Curve::Arc(c, r, from, sweep));
        head(out, a, bend(-ta, lean));
        head(out, b, bend(tb, -lean));
    } else {
        let more = 2.0 * arrow / r.max(EPS);
        out.curves.push(Curve::Arc(c, r, from - more, sweep + 2.0 * more));
        head(out, a, bend(ta, -lean));
        head(out, b, bend(-tb, lean));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_written_in_every_way() {
        let mut s = DimStyle::default();
        assert_eq!(write_length(12.5, &s), "12.5");
        assert_eq!(write_length(-0.001, &s), "0");
        s.trim_zeros = false;
        assert_eq!(write_length(3.0, &s), "3.00");
        s.format = "architectural".into();
        s.decimals = 4;
        assert_eq!(write_length(30.75, &s), "2'-6 3/4\"");
        s.format = "fractional".into();
        assert_eq!(write_length(0.375, &s), "3/8");
        s.angles = "dms".into();
        assert_eq!(write_angle(30.5f64.to_radians(), &s), "30°30'0\"");
    }
    #[test]
    fn inserts_move_like_their_contents() {
        let mut d = Doc::default();
        let e = Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: line(P(1.0, 0.0), P(3.0, 2.0)) };
        d.blocks.insert("b".into(), Rc::new(Block { base: P(1.0, 0.0), entities: vec![e], hidden: false }));
        let i = Shape::Insert { block: "b".into(), p: P(5.0, 5.0), sx: 2.0, sy: 1.0, angle: 0.4, cols: 2, rows: 2, dx: 10.0, dy: 7.0 };
        for m in [Map::turn(P(1.0, 1.0), 1.0), Map::mirror(P(0.0, 0.0), P(1.0, 0.4)), Map::scale(P(2.0, 0.0), 3.0, 3.0)] {
            let (a, b) = (i.strokes(&d), i.moved(&m).strokes(&d));
            assert_eq!(a.len(), 4);
            for (x, y) in a.iter().zip(&b) {
                assert!(m.at(x.end()).dist(y.end()) < 1e-9 && m.at(x.start()).dist(y.start()) < 1e-9);
            }
        }
    }
    #[test]
    fn dimensions_measure() {
        let d = |measure| Dim { measure, at: P(5.0, 5.0), text: String::new(), style: String::new() };
        let s = DimStyle::default();
        assert_eq!(d(Measure::Linear { a: P(0.0, 0.0), b: P(30.0, 40.0), angle: 0.0 }).label(&s), "30");
        assert_eq!(d(Measure::Aligned { a: P(0.0, 0.0), b: P(30.0, 40.0) }).label(&s), "50");
        assert_eq!(d(Measure::Angular { c: P(0.0, 0.0), a: P(1.0, 0.0), b: P(0.0, 2.0) }).label(&s), "90°");
        let mut t = d(Measure::Radial { c: P(0.0, 0.0), on: P(7.0, 0.0) });
        t.text = "4× <>".into();
        assert_eq!(t.label(&s), "4× R7");
        assert!(t.parts(&s, &Doc::default()).text.is_some());
    }
    #[test]
    fn curves_find_their_neighbours() {
        let c = vec![Curve::Line(P(0.0, 0.0), P(1.0, 0.0)), Curve::Line(P(0.0, 1.0), P(0.0, 0.0)), Curve::Line(P(0.0, 1.0), P(1.0, 0.0)), Curve::Line(P(5.0, 5.0), P(6.0, 6.0))];
        let r = chains(c, 1e-6);
        assert_eq!(r.len(), 2);
        assert!(r[0].1 && r[0].0.len() == 3 && !r[1].1);
    }
}
