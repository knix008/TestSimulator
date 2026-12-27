//! Reads JWW drawings, written after the description of the format its maker publishes.
//! Lengths in the file are millimetres on paper; every layer group has a scale of its own.
use crate::construct::upright;
use crate::dxf::Read;
use crate::geom::*;
use crate::model::*;
use std::collections::BTreeMap;
use std::f64::consts::{PI, TAU};
use std::rc::Rc;

type R<T> = Result<T, String>;
const SHORT: &str = "the file ends too early";

#[derive(Clone)]
struct Bytes<'a> {
    d: &'a [u8],
    at: usize,
}
impl<'a> Bytes<'a> {
    fn take(&mut self, n: usize) -> R<&'a [u8]> {
        let end = self.at.checked_add(n).filter(|e| *e <= self.d.len()).ok_or(SHORT)?;
        let v = &self.d[self.at..end];
        self.at = end;
        Ok(v)
    }
    fn byte(&mut self) -> R<u8> {
        Ok(self.take(1)?[0])
    }
    fn word(&mut self) -> R<u16> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }
    fn long(&mut self) -> R<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn real(&mut self) -> R<f64> {
        let mut v = [0; 8];
        v.copy_from_slice(self.take(8)?);
        let v = f64::from_le_bytes(v);
        if v.is_finite() { Ok(v) } else { Err("a number cannot be read".into()) }
    }
    fn point(&mut self) -> R<P> {
        Ok(P(self.real()?, self.real()?))
    }
    /// Text of the old kind is Shift JIS, of the new kind UTF-16; both begin with their length.
    fn text(&mut self) -> R<String> {
        let mut wide = false;
        let mut n = usize::from(self.byte()?);
        if n == 0xff {
            n = usize::from(self.word()?);
            if n == 0xfffe {
                wide = true;
                n = usize::from(self.byte()?);
                if n == 0xff { n = usize::from(self.word()?) }
            }
            if n == 0xffff { n = self.long()? as usize }
        }
        if wide {
            let b = self.take(n.checked_mul(2).ok_or(SHORT)?)?;
            Ok(String::from_utf16_lossy(&b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()))
        } else {
            Ok(encoding_rs::SHIFT_JIS.decode_without_bom_handling(self.take(n)?).0.into_owned())
        }
    }
    fn count(&mut self) -> R<usize> {
        let n = self.word()?;
        Ok(if n == 0xffff { self.long()? as usize } else { usize::from(n) })
    }
}

/// What every entity begins with.
struct Base {
    style: u8,
    color: u16,
    width: u16,
    layer: usize,
    group: usize,
}
struct Dot { p: P, passing: bool }
struct Letters { p: P, end: P, height: f64, angle: f64, text: String }
enum Data {
    Line(P, P),
    Arc { c: P, r: f64, from: f64, sweep: f64, tilt: f64, ratio: f64, whole: bool },
    Dot(Dot),
    Text(Letters),
    /// Lines, dots and the text of a dimension.
    Dim(Vec<(P, P)>, Vec<Dot>, Letters),
    Solid([P; 4], Option<u32>),
    Insert { p: P, sx: f64, sy: f64, angle: f64, number: u32 },
    Block { number: u32, name: String, inside: Vec<(Base, Data)> },
}

#[derive(Clone)]
struct Archive<'a> {
    b: Bytes<'a>,
    version: u32,
    /// Classes and objects share one row of numbers; a class is looked up by its number.
    classes: BTreeMap<usize, String>,
    next: usize,
}
impl Archive<'_> {
    fn base(&mut self) -> R<Base> {
        self.b.long()?;
        let style = self.b.byte()?;
        let color = self.b.word()?;
        let width = if self.version >= 351 { self.b.word()? } else { 0 };
        let (layer, group) = (usize::from(self.b.word()?), usize::from(self.b.word()?));
        self.b.word()?;
        if layer > 15 || group > 15 { return Err("a layer cannot be read".into()) }
        Ok(Base { style, color, width, layer, group })
    }
    fn dot(&mut self) -> R<Dot> {
        let base = self.base()?;
        self.dot_of(&base)
    }
    fn dot_of(&mut self, base: &Base) -> R<Dot> {
        let d = Dot { p: self.b.point()?, passing: self.b.long()? != 0 };
        if base.style == 100 { self.b.take(20)?; }
        Ok(d)
    }
    fn letters(&mut self) -> R<Letters> {
        let (p, end) = (self.b.point()?, self.b.point()?);
        self.b.long()?;
        let (_, height) = (self.b.real()?, self.b.real()?);
        self.b.real()?;
        let angle = self.b.real()?.to_radians();
        self.b.text()?;
        Ok(Letters { p, end, height, angle, text: self.b.text()? })
    }
    fn list(&mut self, depth: usize) -> R<Vec<(Base, Data)>> {
        let n = self.b.count()?;
        (0..n).map(|_| self.object(depth)).collect()
    }
    fn object(&mut self, depth: usize) -> R<(Base, Data)> {
        if depth > 16 { return Err("blocks inside blocks without end".into()) }
        let tag = self.b.word()?;
        let class = if tag == 0xffff {
            self.b.word()?;
            let n = usize::from(self.b.word()?);
            let name = String::from_utf8_lossy(self.b.take(n)?).into_owned();
            self.classes.insert(self.next, name.clone());
            self.next += 1;
            name
        } else {
            let i = if tag == 0x7fff { let l = self.b.long()?; if l & 0x8000_0000 == 0 { return Err("an entity cannot be read".into()) } (l & 0x7fff_ffff) as usize } else if tag & 0x8000 != 0 { usize::from(tag & 0x7fff) } else { return Err("an entity cannot be read".into()) };
            self.classes.get(&i).cloned().ok_or("an unknown class")?
        };
        self.next += 1;
        let base = self.base()?;
        let data = match class.as_str() {
            "CDataSen" => Data::Line(self.b.point()?, self.b.point()?),
            "CDataEnko" => Data::Arc { c: self.b.point()?, r: self.b.real()?, from: self.b.real()?, sweep: self.b.real()?, tilt: self.b.real()?, ratio: self.b.real()?, whole: self.b.long()? != 0 },
            "CDataTen" => Data::Dot(self.dot_of(&base)?),
            "CDataMoji" => Data::Text(self.letters()?),
            "CDataSunpou" => {
                self.base()?;
                let mut lines = vec![(self.b.point()?, self.b.point()?)];
                self.base()?;
                let text = self.letters()?;
                let mut dots = vec![];
                if self.version >= 420 {
                    self.b.word()?;
                    for _ in 0..2 { self.base()?; lines.push((self.b.point()?, self.b.point()?)) }
                    dots = vec![self.dot()?, self.dot()?];
                    // The places that were measured are not drawn.
                    self.dot()?; self.dot()?;
                }
                Data::Dim(lines, dots, text)
            }
            "CDataSolid" => {
                let (a, d, b, c) = (self.b.point()?, self.b.point()?, self.b.point()?, self.b.point()?);
                Data::Solid([a, b, c, d], if base.color == 10 { Some(self.b.long()?) } else { None })
            }
            "CDataBlock" => Data::Insert { p: self.b.point()?, sx: self.b.real()?, sy: self.b.real()?, angle: self.b.real()?, number: self.b.long()? },
            "CDataList" => {
                let number = self.b.long()?;
                self.b.long()?;
                // The time is four bytes long, or eight where the program was built with newer tools.
                let from = self.clone();
                let read = |a: &mut Self, n: usize| -> R<(String, Vec<(Base, Data)>)> { a.b.take(n)?; Ok((a.b.text()?, a.list(depth + 1)?)) };
                let (name, inside) = match read(self, 4) { Ok(v) => v, Err(_) => { *self = from; read(self, 8)? } };
                Data::Block { number, name: name.split("@@Sfig").next().unwrap_or("").trim().to_string(), inside }
            }
            _ => return Err(format!("unknown entity {class}")),
        };
        Ok((base, data))
    }
}

struct Group { state: u32, scale: f64, layers: [u32; 16] }
struct Head {
    size: u32,
    now: (usize, usize),
    groups: Vec<Group>,
    names: Vec<String>,
    /// Widths are hundredths of a millimetre.
    fine: bool,
}
fn head(b: &mut Bytes) -> R<Head> {
    b.text()?;
    let size = b.long()?;
    let now = b.long()? as usize;
    let mut writes = vec![];
    let mut groups = vec![];
    for _ in 0..16 {
        let state = b.long()?;
        writes.push(b.long()? as usize);
        let scale = b.real()?;
        b.long()?;
        let mut layers = [0; 16];
        for l in &mut layers { *l = b.long()?; b.long()?; }
        groups.push(Group { state, scale: if scale > 0.0 { scale } else { 1.0 }, layers });
    }
    b.take(4 * 20)?;
    let fine = (b.long()? as i32) < 0;
    // The origin and the factor of printing, two settings, and the grid.
    b.take(8 * 3 + 4 * 2 + 8 * 5)?;
    let names = (0..256).map(|_| b.text()).collect::<R<Vec<_>>>()?;
    let now = now.min(15);
    Ok(Head { size, now: (now, writes[now].min(15)), groups, names, fine })
}

/// The entities begin after settings that differ from version to version: with the count of the
/// entities and the name of the first class.
fn entities(d: &[u8], from: usize) -> Option<usize> {
    let i = from + d.get(from..)?.windows(11).position(|w| w[..2] == [0xff, 0xff] && w[5] == 0 && &w[6..11] == b"CData")?;
    // More than 65534 entities are counted in a long number.
    let long = i >= from + 6 && d[i - 6..i - 4] == [0xff, 0xff] && u32::from_le_bytes([d[i - 4], d[i - 3], d[i - 2], d[i - 1]]) >= 0xffff;
    if long { Some(i - 6) } else { i.checked_sub(2) }
}

const PENS: [&str; 10] = ["#ffffff", "#00a8c0", "#000000", "#00a000", "#b8a000", "#c000c0", "#0000ff", "#008080", "#ff0080", "#909090"];
const MORE_PENS: [&str; 16] = ["#000000", "#ff0000", "#00c000", "#0000ff", "#b8a000", "#ff00ff", "#00a8c0", "#ffffff", "#c00080", "#c08040", "#ff8000", "#80c080", "#80a0ff", "#a080c0", "#c0c0c0", "#808080"];
const DASHES: [&str; 20] = ["continuous", "continuous", "dash-small", "dash", "dash-large", "dashdot-small", "dashdot", "divide-small", "divide", "dot-small", "continuous", "continuous", "continuous", "continuous", "continuous", "continuous", "dash-large", "dash-large", "dashdot-large", "divide-large"];
const SHEETS: [(u32, &str, f64, f64); 12] = [(0, "A0", 1189.0, 841.0), (1, "A1", 841.0, 594.0), (2, "A2", 594.0, 420.0), (3, "A3", 420.0, 297.0), (4, "A4", 297.0, 210.0), (8, "2A", 1682.0, 1189.0), (9, "3A", 2378.0, 1682.0), (10, "4A", 3364.0, 2378.0), (11, "5A", 4756.0, 3364.0), (12, "10m", 10_000.0, 7071.0), (13, "50m", 50_000.0, 35_355.0), (14, "100m", 100_000.0, 70_711.0)];

struct Maker {
    head: Head,
    blocks: BTreeMap<u32, String>,
    lost: BTreeMap<String, usize>,
    used: std::collections::BTreeSet<(usize, usize)>,
}
impl Maker {
    fn layer(&self, g: usize, l: usize) -> String {
        let name = self.head.names[g * 16 + l].trim();
        if name.is_empty() { format!("{g:X}-{l:X}") } else { format!("{g:X}-{l:X} {name}") }
    }
    fn lost(&mut self, what: &str) {
        *self.lost.entry(what.into()).or_insert(0) += 1;
    }
    fn text(t: &Letters, k: f64) -> Option<Shape> {
        if t.text.trim().is_empty() || t.height <= 0.0 { return None }
        let h = t.height * k;
        let mut s = Text::new(t.p * k, &t.text, h);
        s.angle = norm(t.angle);
        s.up = Up::Bottom;
        // The file tells how long the text is: letters of another font are made to fit.
        let (long, usual) = (t.p.dist(t.end) * k, text_width(&t.text) * h);
        if long > EPS && usual > EPS { s.stretch = (long / usual).clamp(0.2, 5.0) }
        Some(Shape::Text(s))
    }
    /// `k`: units of the drawing for a millimetre on paper; inside a block 1, its insert has the factor.
    fn make(&mut self, list: Vec<(Base, Data)>, within: bool) -> Vec<Entity> {
        let mut out = vec![];
        for (b, data) in list {
            let k = if within { 1.0 } else { self.head.groups[b.group].scale };
            // 0 is the colour of the background: such lines get that of the layer, to be seen.
            let mut color = match b.color { 0 => None, c @ 1..=9 => Some(PENS[usize::from(c)]), c @ 101..=116 => Some(MORE_PENS[usize::from(c) - 101]), _ => Some("#000000") }.map(str::to_string);
            let mut line = Some(DASHES.get(usize::from(b.style)).copied().unwrap_or("continuous"));
            let mut v: Vec<Shape> = vec![];
            match data {
                Data::Line(a, e) => v.push(crate::model::line(a * k, e * k)),
                Data::Arc { c, r, from, sweep, tilt, ratio, whole } => {
                    let sweep = if whole { TAU } else { sweep };
                    v.extend(if (ratio - 1.0).abs() < 1e-9 { Some(if whole { Shape::Circle { c: c * k, r: r * k } } else { Shape::Arc { c: c * k, r: r * k, from: norm(from + tilt), sweep } }) } else { upright(Shape::Ellipse { c: c * k, major: P::polar(r * k, tilt), ratio, from, sweep }) });
                }
                Data::Dot(d) => if d.passing { self.lost("TEMPORARY POINT") } else { v.push(Shape::Point { p: d.p * k }) },
                // Settings of the program are kept as texts far below the paper.
                Data::Text(t) if t.p == P(0.0, -1000.0) && t.text.contains(" = ") => {}
                Data::Text(t) => if t.text.starts_with("^@BM") { self.lost("IMAGE") } else { line = None; v.extend(Self::text(&t, k)) },
                Data::Dim(mut lines, dots, t) => {
                    // Lines and dots that a dimension does not have are written as well: again, or at the origin.
                    lines.dedup();
                    lines.retain(|l| l.0.dist(l.1) > EPS);
                    let dots: Vec<Dot> = dots.into_iter().filter(|d| lines.iter().any(|l| l.0.dist(d.p).min(l.1.dist(d.p)) < 1e-6)).collect();
                    v.extend(lines.into_iter().map(|(a, e)| crate::model::line(a * k, e * k)));
                    v.extend(dots.into_iter().filter(|d| !d.passing).map(|d| Shape::Point { p: d.p * k }));
                    v.extend(Self::text(&t, k));
                }
                Data::Solid(p, own) => {
                    line = None;
                    if let Some(c) = own { color = Some(format!("#{:02x}{:02x}{:02x}", c & 255, c >> 8 & 255, c >> 16 & 255)) }
                    v.extend(solid(b.style, p, k));
                }
                Data::Insert { p, sx, sy, angle, number } => match self.blocks.get(&number) {
                    Some(n) => { line = None; v.push(Shape::Insert { block: n.clone(), p: p * k, sx: sx * k, sy: sy * k, angle, cols: 1, rows: 1, dx: 0.0, dy: 0.0 }) }
                    None => self.lost("BLOCK"),
                },
                Data::Block { .. } => {}
            }
            v.retain(Shape::sound);
            if v.is_empty() { continue }
            self.used.insert((b.group, b.layer));
            let width = (self.head.fine && b.width > 0 && b.width < 1000).then(|| f64::from(b.width) / 100.0);
            let layer = self.layer(b.group, b.layer);
            out.extend(v.into_iter().map(|shape| Entity { id: 0, layer: layer.clone(), pen: Pen { color: color.clone(), width, line: line.map(Into::into) }, shape }));
        }
        out
    }
}
/// A filled quadrangle, or a part of a circle or of a ring.
fn solid(style: u8, p: [P; 4], k: f64) -> Option<Shape> {
    let filled = |loops: Vec<Vec<P>>| Some(Shape::Hatch { loops: loops.into_iter().map(|l| vec![poly(l, true)]).collect(), pattern: "solid".into(), scale: 1.0, angle: 0.0 });
    if style < 101 {
        let mut q: Vec<P> = p.iter().map(|p| *p * k).collect();
        q.dedup_by(|a, b| a.dist(*b) < EPS);
        if q.len() > 1 && q[0].dist(q[q.len() - 1]) < EPS { q.pop(); }
        return (q.len() > 2).then_some(Shape::Solid { points: q });
    }
    // The places of the corners hold other values here; p is start, second, third, end.
    let (c, r, ratio, tilt, from, sweep, more) = (p[0], p[3].0, p[3].1, p[1].0, p[1].1, p[2].0, p[2].1);
    if r <= 0.0 || ratio <= 0.0 { return None }
    let turn = Map::turn(P(0.0, 0.0), tilt);
    let on = |r: f64, short: f64, t: f64| (c + turn.dir(P(r * t.cos(), short * t.sin()))) * k;
    let way = |r: f64, short: f64, sweep: f64| -> Vec<P> { let n = ((sweep.abs() / (PI / 60.0)).ceil() as usize).clamp(2, 240); (0..=n).map(|i| on(r, short, from + sweep * i as f64 / n as f64)).collect() };
    let round = |r: f64, short: f64| { let mut v = way(r, short, TAU); v.pop(); v };
    let all = sweep.abs() >= TAU - 1e-6;
    match style {
        101 if more >= 99.0 || all => filled(vec![round(r, r * ratio)]),
        101 => {
            let mut v = way(r, r * ratio, sweep);
            if more < 0.0 {
                // Outside the arc, up to where the tangents at its ends meet.
                let far = 1.0 / (sweep / 2.0).cos();
                v.push(on(r * far, r * ratio * far, from + sweep / 2.0));
            } else if more < 1.0 { v.push(c * k) }
            filled(vec![v])
        }
        105 | 106 => {
            let short = if style == 106 { (r * ratio - (r - more)).max(0.0) } else { more * ratio };
            if all { return filled(vec![round(r, r * ratio), round(more, short)]) }
            let mut v = way(r, r * ratio, sweep);
            let mut back = way(more, short, sweep);
            back.reverse();
            v.extend(back);
            filled(vec![v])
        }
        _ => { let whole = all || more >= 99.0; upright(Shape::Ellipse { c: c * k, major: P::polar(r * k, tilt), ratio, from, sweep: if whole { TAU } else { sweep } }) }
    }
}

pub fn is(data: &[u8]) -> bool {
    data.starts_with(b"JwwData.")
}
pub fn read(data: &[u8]) -> R<Read> {
    let mut b = Bytes { d: data, at: 8 };
    let version = b.long()?;
    if !(200..10_000).contains(&version) { return Err("this version of the format is not known".into()) }
    let head = head(&mut b)?;
    let mut list = vec![];
    let mut blocks = vec![];
    if let Some(at) = entities(data, b.at) {
        let mut a = Archive { b: Bytes { d: data, at }, version, classes: BTreeMap::new(), next: 1 };
        list = a.list(0)?;
        if list.iter().any(|x| matches!(x.1, Data::Block { .. })) { blocks = std::mem::take(&mut list) } else { blocks = a.list(0)? }
    }
    let mut names: BTreeMap<u32, String> = BTreeMap::new();
    for (_, b) in &blocks {
        if let Data::Block { number, name, .. } = b {
            let base = if name.is_empty() { format!("block-{number}") } else { name.clone() };
            let name = if names.values().any(|n| *n == base) { format!("{base}-{number}") } else { base };
            names.insert(*number, name);
        }
    }
    let mut m = Maker { head, blocks: names.clone(), lost: BTreeMap::new(), used: Default::default() };
    let mut doc = Doc { layers: vec![], point: "dot".into(), point_size: 1.0, ..Doc::default() };
    for (_, b) in blocks {
        if let Data::Block { number, inside, .. } = b {
            let entities = m.make(inside, true);
            doc.blocks.insert(names[&number].clone(), Rc::new(Block { base: P(0.0, 0.0), entities, hidden: false }));
        }
    }
    for e in m.make(list, false) { doc.add(e); }
    let (g, l) = m.head.now;
    m.used.insert((g, l));
    for (g, l) in &m.used {
        let group = &m.head.groups[*g];
        let state = group.state.min(group.layers[*l]);
        doc.layers.push(Layer { shown: state > 0, locked: state == 1, ..Layer::new(&m.layer(*g, *l)) });
    }
    doc.current = m.layer(g, l);
    let scale = m.head.groups[g].scale;
    if let Some((_, name, w, h)) = SHEETS.iter().find(|s| s.0 == m.head.size) { (doc.paper.name, doc.paper.width, doc.paper.height) = ((*name).into(), *w, *h) }
    doc.paper.scale = scale;
    doc.paper.origin = P(-doc.paper.width / 2.0, -doc.paper.height / 2.0) * scale;
    doc.dims.scale = scale;
    doc.tidy();
    Ok(Read { doc, lost: m.lost })
}
