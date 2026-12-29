//! Other programs' files: DWG of every release, DXF from release 12 to 2018, and PIC pictures.
//! DWG goes through DXF, which `dxf.rs` knows in both directions.
use crate::dxf::{self, Read};
use crate::geom::*;
use crate::model::*;
use crate::modify;
use acadrust::{DwgReader, DwgWriter, DxfReader, DxfVersion, DxfWriter};
use std::collections::BTreeMap;
use std::fmt::Write;
use std::io::Cursor;
use std::rc::Rc;

/// Releases as they are named in `save`: `dwg-2018`, `dxf-r14`.
const RELEASES: [(&str, DxfVersion); 8] = [
    ("r13", DxfVersion::AC1012), ("r14", DxfVersion::AC1014), ("2000", DxfVersion::AC1015), ("2004", DxfVersion::AC1018),
    ("2007", DxfVersion::AC1021), ("2010", DxfVersion::AC1024), ("2013", DxfVersion::AC1027), ("2018", DxfVersion::AC1032),
];

pub fn read_dwg(data: &[u8]) -> Result<Read, String> {
    let d = DwgReader::from_stream(Cursor::new(data.to_vec())).read().map_err(|e| e.to_string())?;
    let r = dxf::read(&DxfWriter::new(&d).with_version(DxfVersion::AC1032).write_to_vec().map_err(|e| e.to_string())?)?;
    Ok(r)
}
pub fn save(doc: &Doc, kind: &str) -> Result<Vec<u8>, String> {
    if kind == "dxf-r12" { return Ok(r12(doc)) }
    let (form, release) = kind.split_once('-').ok_or("unknown format")?;
    let version = RELEASES.iter().find(|r| r.0 == release).ok_or("unknown release")?.1;
    let ours = dxf::write(doc, &dxf::picture_name);
    let mut d = DxfReader::from_reader(Cursor::new(ours)).and_then(|r| r.read()).map_err(|e| e.to_string())?;
    d.version = version;
    match form {
        "dwg" => DwgWriter::write_to_vec(&d).map_err(|e| e.to_string()),
        "dxf" => DxfWriter::new(&d).with_version(version).write_to_vec().map_err(|e| e.to_string()),
        _ => Err("unknown format".into()),
    }
}

/// An entity as lines, arcs, circles, polylines, single texts, points and filled areas.
pub fn simple(doc: &Doc, e: &Entity, depth: usize, out: &mut Vec<Entity>) {
    match &e.shape {
        Shape::Ellipse { .. } | Shape::Spline { .. } | Shape::Fit { .. } => {
            let size = e.shape.bounds(doc).size();
            let points = modify_flat(&e.shape, size.0.max(size.1) / 2000.0);
            // The chain of a closed curve comes without its first point at the end.
            let c = e.shape.curves();
            let closed = points.len() > 2 && c.last().is_some_and(|l| l.end().dist(c[0].start()) < 1e-6);
            out.push(Entity { shape: poly(points, closed), ..e.clone() });
        }
        Shape::Insert { .. } | Shape::Dim(_) | Shape::Leader { .. } | Shape::Hatch { .. } => if depth < 16 { for p in modify::explode(e, doc) { simple(doc, &p, depth + 1, out) } },
        Shape::Text(t) if t.multi => modify::explode(e, doc).into_iter().for_each(|p| out.push(p)),
        Shape::Image { .. } => {}
        _ => out.push(e.clone()),
    }
}
fn modify_flat(s: &Shape, tol: f64) -> Vec<P> {
    flat_chain(&s.curves(), tol.max(1e-6))
}

/// The oldest release, which every machine and program reads: no splines, no hatches, plain names.
fn r12(doc: &Doc) -> Vec<u8> {
    let mut o = String::new();
    let mut s = |c: i32, v: &str| { let _ = write!(o, "{c:>3}\r\n{v}\r\n"); };
    let f = |v: f64| { let t = format!("{:.8}", v + 0.0); let t = t.trim_end_matches('0'); if t.ends_with('.') { format!("{t}0") } else { t.to_string() } };
    let name = |n: &str| { let n: String = n.chars().map(|c| if c.is_alphanumeric() || "-_$".contains(c) { c } else { '_' }).collect(); if n.is_empty() { "0".into() } else { n.to_uppercase() } };
    let line = |l: &str| if l == "continuous" { "CONTINUOUS".to_string() } else { l.to_uppercase() };
    let b = doc.bounds();
    let (min, max) = if b.empty() { (P(0.0, 0.0), P(100.0, 100.0)) } else { (b.min, b.max) };
    for (c, v) in [(0, "SECTION"), (2, "HEADER"), (9, "$ACADVER"), (1, "AC1009")] { s(c, v) }
    for (n, p) in [("$EXTMIN", min), ("$EXTMAX", max)] { s(9, n); s(10, &f(p.0)); s(20, &f(p.1)); s(30, "0.0") }
    for (c, v) in [(0, "ENDSEC"), (0, "SECTION"), (2, "TABLES"), (0, "TABLE"), (2, "LTYPE")] { s(c, v) }
    s(70, &LINES.len().to_string());
    for (n, dash) in LINES {
        s(0, "LTYPE"); s(2, &line(n)); s(70, "0"); s(3, ""); s(72, "65"); s(73, &dash.len().to_string()); s(40, &f(dash.iter().sum()));
        for (i, d) in dash.iter().enumerate() { s(49, &f(if i % 2 == 0 { *d } else { -d })) }
    }
    s(0, "ENDTAB"); s(0, "TABLE"); s(2, "LAYER"); s(70, &doc.layers.len().to_string());
    for l in &doc.layers {
        s(0, "LAYER"); s(2, &name(&l.name)); s(70, &(i32::from(!l.shown) + 4 * i32::from(l.locked)).to_string());
        s(62, &dxf::nearest_index(&l.color).to_string()); s(6, &line(&l.line));
    }
    for (c, v) in [(0, "ENDTAB"), (0, "ENDSEC"), (0, "SECTION"), (2, "ENTITIES")] { s(c, v) }
    let mut all = vec![];
    doc.entities.iter().for_each(|e| simple(doc, e, 0, &mut all));
    for e in &all {
        let head = |s: &mut dyn FnMut(i32, &str), kind: &str| {
            s(0, kind); s(8, &name(&e.layer));
            if let Some(l) = &e.pen.line { s(6, &line(l)) }
            if let Some(c) = &e.pen.color { s(62, &dxf::nearest_index(c).to_string()) }
        };
        let at = |s: &mut dyn FnMut(i32, &str), c: i32, p: P| { s(c, &f(p.0)); s(c + 10, &f(p.1)); s(c + 20, "0.0") };
        match &e.shape {
            Shape::Point { p } => { head(&mut s, "POINT"); at(&mut s, 10, *p) }
            Shape::Line { a, b } => { head(&mut s, "LINE"); at(&mut s, 10, *a); at(&mut s, 11, *b) }
            Shape::Circle { c, r } => { head(&mut s, "CIRCLE"); at(&mut s, 10, *c); s(40, &f(*r)) }
            Shape::Arc { c, r, from, sweep } => {
                let (a, b) = if *sweep < 0.0 { (from + sweep, *from) } else { (*from, from + sweep) };
                head(&mut s, "ARC"); at(&mut s, 10, *c); s(40, &f(*r)); s(50, &f(norm(a).to_degrees())); s(51, &f(norm(b).to_degrees()));
            }
            Shape::Poly { nodes, closed } => {
                head(&mut s, "POLYLINE"); s(66, "1"); at(&mut s, 10, P(0.0, 0.0)); s(70, if *closed { "1" } else { "0" });
                for n in nodes { s(0, "VERTEX"); s(8, &name(&e.layer)); at(&mut s, 10, n.p); if n.bulge != 0.0 { s(42, &f(n.bulge)) } }
                s(0, "SEQEND"); s(8, &name(&e.layer));
            }
            Shape::Text(t) => {
                let (h, v) = (match t.along { Along::Left => 0, Along::Center => 1, Along::Right => 2 }, match t.up { Up::Base => 0, Up::Bottom => 1, Up::Middle => 2, Up::Top => 3 });
                head(&mut s, "TEXT"); at(&mut s, 10, t.p); s(40, &f(t.height)); s(1, &dxf::escaped(&t.text).replace(['\r', '\n'], " ")); s(50, &f(t.angle.to_degrees())); s(41, &f(t.stretch));
                if h + v > 0 { s(72, &h.to_string()); s(73, &v.to_string()); at(&mut s, 11, t.p) }
            }
            Shape::Solid { points } => for [a, b, c] in triangles(points) {
                head(&mut s, "SOLID"); at(&mut s, 10, a); at(&mut s, 11, b); at(&mut s, 12, c); at(&mut s, 13, c);
            },
            _ => {}
        }
    }
    s(0, "ENDSEC"); s(0, "EOF");
    dxf::plain_letters(&o)
}

// ───────────── PIC: pictures in words, `line from 0,0 to 10,5`

pub fn is_pic(data: &[u8]) -> bool {
    std::str::from_utf8(&data[..data.len().min(4000)]).or_else(|e| std::str::from_utf8(&data[..e.valid_up_to()])).is_ok_and(|t| t.lines().any(|l| l.trim_start().starts_with(".PS")))
}
fn words(l: &str) -> Vec<String> {
    let mut out = vec![];
    let mut it = l.chars().peekable();
    while let Some(c) = it.next() {
        if c == '"' { let mut t = String::from("\""); for c in it.by_ref() { if c == '"' { break } t.push(c) } out.push(t) }
        else if c == '#' { break }
        else if c.is_alphanumeric() || c == '.' || c == '-' { let mut t = String::from(c); while let Some(c) = it.next_if(|c| c.is_alphanumeric() || matches!(c, '.' | '_')) { t.push(c) } out.push(t) }
        else if c == ',' { out.push(",".into()) }
    }
    out
}
/// Lines, arrows, boxes, circles, ellipses, arcs, splines and words between `.PS` and `.PE`. Lengths are inches there.
pub fn read_pic(data: &[u8]) -> Result<Read, String> {
    let text = String::from_utf8_lossy(data);
    let mut doc = Doc { unit: "in".into(), ..Doc::default() };
    let mut lost = BTreeMap::new();
    let mut here = P(0.0, 0.0);
    let mut way = P(1.0, 0.0);
    let body = text.lines().skip_while(|l| !l.trim_start().starts_with(".PS")).skip(1).take_while(|l| !l.trim_start().starts_with(".PE"));
    for l in body.flat_map(|l| l.split(';')) {
        let w = words(l);
        let Some(first) = w.first() else { continue };
        let quoted: Vec<&str> = w.iter().filter_map(|w| w.strip_prefix('"')).collect();
        let num = |k: &[&str]| w.iter().position(|x| k.contains(&x.as_str())).and_then(|i| w.get(i + 1)).and_then(|v| v.parse::<f64>().ok()).filter(|v| v.is_finite());
        let point = |i: usize| -> Option<P> { let a: f64 = w.get(i + 1)?.parse().ok()?; if w.get(i + 2)? != "," { return None } let b: f64 = w.get(i + 3)?.parse().ok()?; (a.is_finite() && b.is_finite()).then_some(P(a, b)) };
        let find = |k: &str| w.iter().position(|x| x == k).and_then(point);
        let mut add = |s: Shape| if s.sound() { doc.entities.push(Rc::new(Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: s })) };
        let mid = match first.as_str() {
            "right" | "left" | "up" | "down" if w.len() == 1 => { way = turned(first); continue }
            "line" | "arrow" | "spline" | "move" => {
                let mut at = find("from").unwrap_or(here);
                let mut path = vec![at];
                let mut step = P(0.0, 0.0);
                for (i, x) in w.iter().enumerate().skip(1) {
                    match x.as_str() {
                        "to" => if let Some(p) = point(i) { at = p; path.push(p); step = P(0.0, 0.0) },
                        "right" | "left" | "up" | "down" => { way = turned(x); step = step + way * w.get(i + 1).and_then(|v| v.parse().ok()).unwrap_or(0.5) }
                        "then" => if step.len() > 0.0 { at = at + step; path.push(at); step = P(0.0, 0.0) },
                        _ => {}
                    }
                }
                if step.len() > 0.0 { path.push(at + step) } else if path.len() == 1 { path.push(at + way * 0.5) }
                here = path[path.len() - 1];
                let mid = path[0].mid(path[path.len() - 1]);
                match first.as_str() {
                    "move" => {}
                    "arrow" => { let mut back = path.clone(); back.reverse(); add(Shape::Leader { points: back, text: String::new() }) }
                    "spline" if path.len() > 2 => add(Shape::Fit { points: path, closed: false }),
                    _ if path.len() == 2 => add(line(path[0], path[1])),
                    _ => add(poly(path, false)),
                }
                mid
            }
            "box" | "circle" | "ellipse" => {
                let r = num(&["rad", "radius"]).or_else(|| num(&["diam", "diameter"]).map(|d| d / 2.0)).unwrap_or(0.25);
                let (wide, high) = match first.as_str() { "circle" => (2.0 * r, 2.0 * r), _ => (num(&["wid", "width"]).unwrap_or(0.75), num(&["ht", "height"]).unwrap_or(0.5)) };
                let c = find("at").unwrap_or(here + P(way.0 * wide / 2.0, way.1 * high / 2.0));
                match first.as_str() {
                    "circle" => add(Shape::Circle { c, r }),
                    "box" => add(poly([P(-1.0, -1.0), P(1.0, -1.0), P(1.0, 1.0), P(-1.0, 1.0)].map(|k| c + P(k.0 * wide / 2.0, k.1 * high / 2.0)), true)),
                    _ => { let (major, ratio) = if wide >= high { (P(wide / 2.0, 0.0), high / wide) } else { (P(0.0, high / 2.0), wide / high) }; add(Shape::Ellipse { c, major, ratio, from: 0.0, sweep: std::f64::consts::TAU }) }
                }
                here = c + P(way.0 * wide / 2.0, way.1 * high / 2.0);
                c
            }
            "arc" => {
                let (a, r) = (find("from").unwrap_or(here), num(&["rad", "radius"]).unwrap_or(0.25));
                let b = find("to").unwrap_or(a + P(r, r));
                let d = b - a;
                let r = r.max(d.len() / 2.0);
                let side = if w.iter().any(|x| x == "cw") { -1.0 } else { 1.0 };
                let c = find("at").unwrap_or_else(|| a.mid(b) + P(-d.1, d.0) * (side * (r * r - d.len() * d.len() / 4.0).max(0.0).sqrt() / d.len().max(1e-9)));
                let (from, to) = ((a - c).angle(), (b - c).angle());
                add(Shape::Arc { c, r: (a - c).len(), from, sweep: if side > 0.0 { norm(to - from) } else { -norm(from - to) } });
                here = b;
                c
            }
            x if x.starts_with('"') => find("at").unwrap_or(here),
            x if x.starts_with('.') => continue,
            x => { *lost.entry(x.to_string()).or_insert(0) += 1; continue }
        };
        let n = quoted.len() as f64;
        for (i, t) in quoted.iter().enumerate() {
            let mut t = Text::new(mid + P(0.0, ((n - 1.0) / 2.0 - i as f64) * 0.18), t, 0.1);
            t.along = Along::Center;
            t.up = Up::Middle;
            add(Shape::Text(t));
        }
    }
    if doc.entities.is_empty() { return Err("no picture between .PS and .PE".into()) }
    doc.tidy();
    Ok(Read { doc, lost })
}
fn turned(w: &str) -> P {
    match w { "left" => P(-1.0, 0.0), "up" => P(0.0, 1.0), "down" => P(0.0, -1.0), _ => P(1.0, 0.0) }
}
