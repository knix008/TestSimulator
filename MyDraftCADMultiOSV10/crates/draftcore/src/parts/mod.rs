//! The library of parts: thousands of them, drawn when they are asked for from tables of sizes.
//!
//! A part is told in strokes, separated by `/`. A letter, then places `x,y` and numbers:
//! `L` lines, `G` closed polygon, `R` rectangle, `B` rectangle with round corners (radius), `C` circle (radius),
//! `A` arc (radius, from, to in degrees), `E` ellipse (half axes), `F` filled polygon, `H` hatched polygon (scale first),
//! `D` filled piece of a circle (radius, from, to; then corners outside the arc),
//! `K` regular polygon (radius, corners, angle), `S` smooth curve, `O` smooth closed curve, `Z` gear (module, teeth, angle),
//! `T` text (height). Before the letter: `~` thin, `-` hidden, `.` centre line. `@ x,y angle size` moves what follows,
//! `@` alone ends that. A part is placed by its origin.
mod building;
mod control;
mod electric;
mod fasteners;
mod interior;
mod machine;
mod motion;
mod outdoor;
mod piping;
mod signs;
mod steel;
mod symbols;

use crate::construct;
use crate::geom::{Map, P};
use crate::model::{Along, Doc, Entity, Node, Pen, Shape, Text, Up};
use std::f64::consts::TAU;
use std::sync::OnceLock;

pub struct Item {
    pub id: String,
    pub ko: String,
    pub en: String,
    pub strokes: String,
}
/// Parts of one kind: a heading within a group.
pub struct Set {
    pub ko: &'static str,
    pub en: &'static str,
    pub items: Vec<Item>,
}
pub struct Group {
    pub id: &'static str,
    /// machine, piping, electric, building, drawing
    pub field: &'static str,
    pub ko: &'static str,
    pub en: &'static str,
    pub sets: Vec<Set>,
}

fn item(id: impl Into<String>, ko: impl Into<String>, en: impl Into<String>, strokes: impl Into<String>) -> Item {
    Item { id: id.into(), ko: ko.into(), en: en.into(), strokes: strokes.into() }
}
fn set(ko: &'static str, en: &'static str, items: impl IntoIterator<Item = Item>) -> Set {
    Set { ko, en, items: items.into_iter().collect() }
}
/// Parts written out one by one: id, names, strokes.
fn list(l: &[(&str, &str, &str, &str)]) -> Vec<Item> {
    l.iter().map(|i| item(i.0, i.1, i.2, i.3)).collect()
}
fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}
/// Strokes once as they are and once mirrored in the x axis.
fn both(s: &str) -> String {
    format!("{s}/@ 0,0 180 -1/{s}/@")
}
/// A name for a number in an id: no points.
fn tag(v: f64) -> String {
    format!("{v}").replace('.', "_")
}
/// A place on a circle, in degrees.
fn polar(r: f64, deg: f64) -> (f64, f64) {
    let (x, y) = (r * deg.to_radians().cos(), r * deg.to_radians().sin());
    ((x * 1e4).round() / 1e4, (y * 1e4).round() / 1e4)
}
/// Two centre lines across.
fn cross(r: f64) -> String {
    format!("/.L {},0 {r},0/.L 0,{} 0,{r}", -r, -r)
}
/// Circles of radius `r` evenly on a circle of radius `on`.
fn holes(n: usize, on: f64, r: f64, first: f64) -> String {
    (0..n).map(|i| { let q = polar(on, first + 360.0 * i as f64 / n as f64); format!("/C {},{} {r}", q.0, q.1) }).collect()
}

/// Every group with its parts.
pub fn all() -> &'static [Group] {
    static ALL: OnceLock<Vec<Group>> = OnceLock::new();
    ALL.get_or_init(|| [fasteners::groups(), machine::groups(), motion::groups(), steel::groups(), symbols::groups(), piping::groups(), electric::groups(), control::groups(), building::groups(), interior::groups(), outdoor::groups(), signs::groups()].into_iter().flatten().collect())
}
pub fn find(id: &str) -> Option<&'static Item> {
    all().iter().flat_map(|g| &g.sets).flat_map(|s| &s.items).find(|i| i.id == id)
}

/// The drawing of a part, in millimetres; None: its strokes cannot be read.
pub fn draw(strokes: &str) -> Option<Doc> {
    let mut d = Doc::default();
    let mut map = Map::ONE;
    for stroke in strokes.split('/').map(str::trim).filter(|s| !s.is_empty()) {
        let (pen, stroke) = match stroke.as_bytes()[0] {
            b'~' => (Pen { width: Some(0.18), ..Pen::default() }, &stroke[1..]),
            b'-' => (Pen { width: Some(0.18), line: Some("dash".into()), ..Pen::default() }, &stroke[1..]),
            b'.' => (Pen { width: Some(0.13), line: Some("center".into()), ..Pen::default() }, &stroke[1..]),
            _ => (Pen::default(), stroke),
        };
        let (kind, rest) = (stroke.get(..1)?, stroke.get(1..)?.trim());
        if kind == "T" {
            let mut w = rest.splitn(3, ' ');
            let (x, y) = w.next()?.split_once(',')?;
            let (x, y, high): (f64, f64, f64) = (x.parse().ok()?, y.parse().ok()?, w.next()?.parse().ok()?);
            let text = Text { p: P(x, y), text: w.next()?.replace('|', "/"), height: high, angle: 0.0, along: Along::Center, up: Up::Middle, stretch: 1.0, spacing: 1.0, font: String::new(), multi: false, width: 0.0 };
            d.add(Entity { id: 0, layer: "0".into(), pen, shape: Shape::Text(text).moved(&map) });
            continue;
        }
        let n: Vec<f64> = rest.split([' ', ',']).filter(|s| !s.is_empty()).map(|s| s.parse::<f64>().ok().filter(|v| v.is_finite())).collect::<Option<_>>()?;
        let at = |i: usize| Some(P(*n.get(i)?, *n.get(i + 1)?));
        let points = |from: usize| -> Option<Vec<P>> { let l = &n[from.min(n.len())..]; (l.len() % 2 == 0 && l.len() >= 4).then(|| l.chunks(2).map(|c| P(c[0], c[1])).collect()) };
        let poly = |l: Vec<P>, closed: bool| Shape::Poly { nodes: l.into_iter().map(|p| Node { p, bulge: 0.0 }).collect(), closed };
        let shapes = match kind {
            "@" => {
                map = if n.is_empty() { Map::ONE } else { let k = n.get(3).copied().unwrap_or(1.0); Map::scale(P(0.0, 0.0), k, k.abs()).then(&Map::turn(P(0.0, 0.0), n.get(2).copied().unwrap_or(0.0).to_radians())).then(&Map::shift(at(0)?)) };
                continue;
            }
            "L" => { let l = points(0)?; if l.len() == 2 { vec![Shape::Line { a: l[0], b: l[1] }] } else { vec![poly(l, false)] } }
            "G" => vec![poly(points(0)?, true)],
            "F" => vec![Shape::Solid { points: points(0)? }],
            "D" => {
                let (c, r) = (at(0)?, *n.get(2).filter(|r| **r > 0.0)?);
                let (from, to) = (n.get(3).copied().unwrap_or(0.0), n.get(4).copied().unwrap_or(360.0));
                let k = ((to - from).abs() / 7.5).ceil().max(1.0) as usize;
                let on = (0..k + usize::from(to - from < 360.0)).map(|i| c + P::polar(r, (from + (to - from) * i as f64 / k as f64).to_radians()));
                vec![Shape::Solid { points: on.chain(n.get(5..).unwrap_or(&[]).chunks_exact(2).map(|q| P(q[0], q[1]))).collect() }]
            }
            "S" => vec![Shape::Fit { points: points(0)?, closed: false }],
            "O" => vec![Shape::Fit { points: points(0)?, closed: true }],
            "R" => { let (a, b) = (at(0)?, at(2)?); vec![poly(vec![a, P(b.0, a.1), b, P(a.0, b.1)], true)] }
            "B" => {
                let (a, b, r) = (at(0)?, at(2)?, *n.get(4)?);
                let q = [(P(a.0 + r, a.1), 0.0), (P(b.0 - r, a.1), 1.0), (P(b.0, a.1 + r), 0.0), (P(b.0, b.1 - r), 1.0), (P(b.0 - r, b.1), 0.0), (P(a.0 + r, b.1), 1.0), (P(a.0, b.1 - r), 0.0), (P(a.0, a.1 + r), 1.0)];
                vec![Shape::Poly { nodes: q.into_iter().map(|(p, b)| Node { p, bulge: b * (TAU / 16.0).tan() }).collect(), closed: true }]
            }
            "C" => vec![Shape::Circle { c: at(0)?, r: *n.get(2).filter(|r| **r > 0.0)? }],
            "A" => { let (from, to) = (*n.get(3)?, *n.get(4)?); let sweep = (to - from).rem_euclid(360.0); vec![Shape::Arc { c: at(0)?, r: *n.get(2).filter(|r| **r > 0.0)?, from: from.to_radians(), sweep: if sweep == 0.0 { TAU } else { sweep.to_radians() } }] }
            "E" => { let (a, b) = (*n.get(2)?, *n.get(3)?); vec![Shape::Ellipse { c: at(0)?, major: if a >= b { P(a, 0.0) } else { P(0.0, b) }, ratio: a.min(b) / a.max(b), from: 0.0, sweep: TAU }] }
            "K" => { let (c, r, k, a) = (at(0)?, *n.get(2)?, *n.get(3)?, n.get(4).copied().unwrap_or(0.0)); vec![poly((0..k as usize).map(|i| c + P::polar(r, a.to_radians() + TAU * i as f64 / k)).collect(), true)] }
            "H" => vec![Shape::Hatch { loops: vec![vec![poly(points(1)?, true)]], pattern: "lines".into(), scale: *n.first().filter(|v| **v > 0.0)?, angle: 0.0 }],
            "Z" => construct::gear(at(0)?, *n.get(2)?, *n.get(3)? as usize, 20f64.to_radians(), n.get(4).copied().unwrap_or(0.0).to_radians()),
            _ => return None,
        };
        for s in shapes { d.add(Entity { id: 0, layer: "0".into(), pen: pen.clone(), shape: s.moved(&map) }); }
    }
    Some(d)
}
