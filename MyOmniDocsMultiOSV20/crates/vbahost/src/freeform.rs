//! Shapes drawn point by point (BuildFreeform, AddPolyline, AddCurve) and decorative text, for sheets and slides.

use crate::obj::ArgsX;
use serde_json::json;
use slidecore::model::{CustomGeom, El, Fill};
use std::cell::RefCell;
use std::rc::Rc;
use vba::run::error::{RtError, Run};
use vba::run::value::Array;
use vba::run::vm::Args;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Step {
    Line([f64; 2]),
    /// Both control points and the end.
    Curve([f64; 6]),
}

#[derive(PartialEq, Debug)]
struct Data {
    from: [f64; 2],
    steps: Vec<Step>,
}

/// The FreeformBuilder: shared, as objects are.
#[derive(Clone, PartialEq, Debug)]
pub struct Path(Rc<RefCell<Data>>);

impl Path {
    pub fn start(x: f64, y: f64) -> Path {
        Path(Rc::new(RefCell::new(Data { from: [x, y], steps: Vec::new() })))
    }

    /// AddNodes SegmentType, EditingType, X1, Y1, X2, Y2, X3, Y3.
    pub fn call_add(&self, a: &Args) -> Run<()> {
        let n = |i: usize, k: &str| a.num(i, k);
        let curve = a.need(0, "segmenttype")?.to_i32()? == 1;
        let first = [a.need(2, "x1")?.to_f64()?, a.need(3, "y1")?.to_f64()?];
        let mut d = self.0.borrow_mut();
        let step = match (curve, n(4, "x2")?, n(5, "y2")?, n(6, "x3")?, n(7, "y3")?) {
            (true, Some(x2), Some(y2), Some(x3), Some(y3)) => Step::Curve([first[0], first[1], x2, y2, x3, y3]),
            // A curve with one point bends softly to it.
            (true, ..) => {
                let at = last(&d);
                let part = |a: f64, b: f64, k: f64| a + (b - a) * k;
                Step::Curve([part(at[0], first[0], 0.4), at[1], part(at[0], first[0], 0.6), first[1], first[0], first[1]])
            }
            _ => Step::Line(first),
        };
        d.steps.push(step);
        Ok(())
    }

    /// The shape; a path that ends where it began is closed and filled.
    pub fn shape(&self) -> Run<El> {
        let d = self.0.borrow();
        if d.steps.is_empty() {
            return Err(RtError::new(5));
        }
        let mut all: Vec<[f64; 2]> = vec![d.from];
        for s in &d.steps {
            match s {
                Step::Line(p) => all.push(*p),
                Step::Curve(c) => all.extend(c.chunks(2).map(|p| [p[0], p[1]])),
            }
        }
        let edge = |i: usize, f: fn(f64, f64) -> f64, from: f64| all.iter().map(|p| p[i]).fold(from, f);
        let (x, y) = (edge(0, f64::min, f64::MAX), edge(1, f64::min, f64::MAX));
        let (w, h) = ((edge(0, f64::max, f64::MIN) - x).max(0.01), (edge(1, f64::max, f64::MIN) - y).max(0.01));
        let at = |px: f64, py: f64| format!("{} {}", round(px - x), round(py - y));
        let mut path = format!("M{}", at(d.from[0], d.from[1]));
        for s in &d.steps {
            path += &match s {
                Step::Line(p) => format!("L{}", at(p[0], p[1])),
                Step::Curve(c) => format!("C{} {} {}", at(c[0], c[1]), at(c[2], c[3]), at(c[4], c[5])),
            };
        }
        let end = last(&d);
        let closed = (end[0] - d.from[0]).abs() < 0.05 && (end[1] - d.from[1]).abs() < 0.05;
        if closed {
            path.push('Z');
        }
        Ok(El { kind: "shape".into(), x, y, w, h, custom: Some(CustomGeom { w: round(w), h: round(h), path }), fill: Some(if closed { Fill::solid("#4472c4") } else { Fill::None }), ..Default::default() })
    }
}

fn round(n: f64) -> f64 {
    (n * 1000.0).round() / 1000.0
}
fn last(d: &Data) -> [f64; 2] {
    match d.steps.last() {
        Some(Step::Line(p)) => *p,
        Some(Step::Curve(c)) => [c[4], c[5]],
        None => d.from,
    }
}

/// AddPolyline and AddCurve: an array (1 To n, 1 To 2) of points.
pub fn from_points(a: &Array, curve: bool) -> Run<El> {
    let [(r1, r2), (c1, c2)] = a.dims[..] else { return Err(RtError::new(13)) };
    let n = (r2 - r1 + 1) as usize;
    if c2 - c1 != 1 || n < 2 {
        return Err(RtError::new(5));
    }
    let mut p = Vec::with_capacity(n);
    for i in 0..n {
        p.push([a.data[i].to_f64()?, a.data[n + i].to_f64()?]);
    }
    let path = Path::start(p[0][0], p[0][1]);
    {
        let mut d = path.0.borrow_mut();
        if curve {
            if n % 3 != 1 {
                return Err(RtError::new(5));
            }
            d.steps.extend(p[1..].chunks(3).map(|c| Step::Curve([c[0][0], c[0][1], c[1][0], c[1][1], c[2][0], c[2][1]])));
        } else {
            d.steps.extend(p[1..].iter().map(|c| Step::Line(*c)));
        }
    }
    path.shape()
}

/// AddTextEffect PresetTextEffect, Text, FontName, FontSize, FontBold, FontItalic, Left, Top.
pub fn text_effect(a: &Args, color: &str) -> Run<El> {
    let text = a.text(1, "text")?.unwrap_or_default();
    let size = a.num(3, "fontsize")?.unwrap_or(36.0).clamp(1.0, 4000.0);
    let font = a.text(2, "fontname")?.unwrap_or_else(|| "Arial".into());
    let on = |i: usize, k: &str| -> Run<bool> { Ok(a.num(i, k)?.unwrap_or(0.0) != 0.0) };
    let (bold, italic) = (on(4, "fontbold")?, on(5, "fontitalic")?);
    // Letters of the East are as wide as they are high.
    let wide = |l: &str| l.chars().map(|c| if (c as u32) > 0x2E80 { 1.0 } else { 0.56 }).sum::<f64>();
    let lines: Vec<&str> = text.split(['\r', '\n']).filter(|l| !l.is_empty()).collect();
    let w = lines.iter().map(|l| wide(l)).fold(1.0, f64::max) * size;
    let h = lines.len().max(1) as f64 * size * 1.25;
    // The looks of the old gallery in turn: filled, an outline, with a shadow.
    let preset = a.int(0, "presettexteffect")?.unwrap_or(0);
    let mut art = json!({ "text": text, "font": font, "size": size, "bold": bold, "italic": italic, "fill": { "kind": "solid", "color": color }, "outline": null });
    if preset % 3 == 1 {
        art["fill"] = json!({ "kind": "none", "color": color });
        art["outline"] = json!({ "color": color, "width": 1 });
    } else if preset % 3 == 2 {
        art["shadow"] = json!({ "color": "#000000", "opacity": 0.4, "dx": 2, "dy": 2, "blur": 3 });
    }
    Ok(El { kind: "wordart".into(), x: a.num(6, "left")?.unwrap_or(0.0), y: a.num(7, "top")?.unwrap_or(0.0), w, h, art: Some(art), ..Default::default() })
}
