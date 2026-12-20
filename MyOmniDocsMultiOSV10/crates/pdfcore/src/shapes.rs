//! The drawings of a page (lines, boxes, curves, colour blends) as things one can pick: which path stands
//! where and how it looks; moving, sizing, turning, recolouring and removing it in the content stream.
//!
//! A path has no object in the file, only instructions: it is named by the number of the instruction that
//! paints it, with the numbers of the form drawings it lies in before that ("7/12").

use crate::content::{color_hex, parse_color, rgb_op};
use crate::cstream::{mul, page_content, parse, placing, serialize, set_page_content, Inst, Mat};
use crate::geom::View;
use crate::obj::{flate_stream, name, nums, Dict, Model, Obj};
use crate::redact::{add_res, invert, res_entry};
use crate::text::r2;
use serde_json::{json, Value};
use std::collections::HashMap;

mod copy;
pub use copy::{copy, paste};

const ID: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
/// Forms in forms are followed this deep.
const DEPTH: usize = 8;

type Pt = (f64, f64);
type Box4 = [f64; 4];
type Key = Vec<usize>;

fn num(a: &[Obj], k: usize) -> f64 {
    a.get(k).and_then(|o| o.as_f64()).unwrap_or(0.0)
}

fn at(m: Mat, p: Pt) -> Pt {
    (m[0] * p.0 + m[2] * p.1 + m[4], m[1] * p.0 + m[3] * p.1 + m[5])
}

fn mat(a: &[Obj]) -> Option<Mat> {
    (a.len() >= 6).then(|| [0, 1, 2, 3, 4, 5].map(|k| num(a, k)))
}

fn size_of(m: Mat) -> f64 {
    (m[0] * m[3] - m[1] * m[2]).abs().sqrt()
}

fn cut(a: Box4, b: Box4) -> Box4 {
    [a[0].max(b[0]), a[1].max(b[1]), a[2].min(b[2]), a[3].min(b[3])]
}

fn around(p: impl Iterator<Item = Pt>) -> Option<Box4> {
    p.filter(|p| p.0.is_finite() && p.1.is_finite())
        .fold(None, |b: Option<Box4>, p| Some(b.map_or([p.0, p.1, p.0, p.1], |b| [b[0].min(p.0), b[1].min(p.1), b[2].max(p.0), b[3].max(p.1)])))
}

/// The box around a box after `m`.
fn mapped(b: Box4, m: Mat) -> Box4 {
    around([(b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])].into_iter().map(|p| at(m, p))).unwrap_or([0.0; 4])
}

fn op(o: &str, args: Vec<Obj>) -> Inst {
    Inst { args, op: o.into(), raw: None }
}

fn cm(m: Mat) -> Inst {
    op("cm", m.iter().map(|v| Obj::Real(*v)).collect())
}

fn rect_op(b: Box4) -> Inst {
    op("re", vec![b[0].into(), b[1].into(), (b[2] - b[0]).into(), (b[3] - b[1]).into()])
}

/// Nothing outside the box is drawn from here on.
fn clip_to(out: &mut Vec<Inst>, b: Box4) {
    out.extend([rect_op(b), op("W", vec![]), op("n", vec![])]);
}

/// How a path instruction paints: (fill, line, even-odd, closes first). `None` for other instructions.
fn paints(o: &str) -> Option<(bool, bool, bool, bool)> {
    Some(match o {
        "f" | "F" => (true, false, false, false),
        "f*" => (true, false, true, false),
        "S" => (false, true, false, false),
        "s" => (false, true, false, true),
        "B" => (true, true, false, false),
        "B*" => (true, true, true, false),
        "b" => (true, true, false, true),
        "b*" => (true, true, true, true),
        "n" => (false, false, false, false),
        _ => return None,
    })
}

fn painter(fill: bool, line: bool, odd: bool, close: bool) -> &'static str {
    match (fill, line, odd, close) {
        (true, true, false, false) => "B",
        (true, true, true, false) => "B*",
        (true, true, false, true) => "b",
        (true, true, true, true) => "b*",
        (true, false, false, _) => "f",
        (true, false, true, _) => "f*",
        (false, true, _, false) => "S",
        (false, true, _, true) => "s",
        (false, false, ..) => "n",
    }
}

#[derive(Clone, PartialEq)]
enum Ink {
    Plain([f64; 3]),
    /// A pattern by its name in the resources.
    Pattern(Vec<u8>),
    Other,
}

impl Ink {
    fn json(&self) -> Value {
        match self {
            Ink::Plain(c) => json!(color_hex(*c)),
            Ink::Pattern(_) => json!("pattern"),
            Ink::Other => json!("other"),
        }
    }
}

/// One instruction (or a clipping path of several) that is still in force: what kind it is and where it stands.
#[derive(Clone)]
struct Kept {
    kind: &'static str,
    from: usize,
    to: usize,
}

#[derive(Clone)]
struct Level {
    ctm: Mat,
    fill: Ink,
    line: Ink,
    spaces: [Vec<u8>; 2],
    width: f64,
    clip: Option<Box4>,
    kept: Vec<Kept>,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Path,
    /// A colour blend that fills the clipping path (`sh`).
    Blend,
    /// A picture, a form drawing or a whole text object, moved as it is.
    Thing,
}

struct Shape {
    /// Form drawings the path lies in, then its own painting instruction.
    key: Key,
    /// First instruction of the path.
    from: usize,
    ctm: Mat,
    /// From the space of the stream the path stands in to the page's.
    outer: Mat,
    parts: Vec<Vec<Pt>>,
    fill: Option<Ink>,
    line: Option<Ink>,
    odd: bool,
    width: f64,
    clip: Option<Box4>,
    kind: Kind,
    levels: Vec<Vec<Kept>>,
}

impl Shape {
    /// What is seen of it, in the page's space.
    fn bounds(&self) -> Option<Box4> {
        let b = if self.kind == Kind::Blend { self.clip? } else { around(self.parts.iter().flatten().copied())? };
        let w = if self.line.is_some() { self.width / 2.0 } else { 0.0 };
        let b = [b[0] - w, b[1] - w, b[2] + w, b[3] + w];
        let b = self.clip.map_or(b, |c| cut(b, c));
        (b[2] >= b[0] - 1e-6 && b[3] >= b[1] - 1e-6).then_some(b)
    }

    fn key(&self) -> String {
        written(&self.key)
    }

    /// Whether the point lies on the shape, or nearer to it than `near`.
    fn hit(&self, p: Pt, near: f64) -> bool {
        let Some(b) = self.bounds() else { return false };
        if p.0 < b[0] - near || p.0 > b[2] + near || p.1 < b[1] - near || p.1 > b[3] + near {
            return false;
        }
        if self.kind == Kind::Blend || self.fill.is_some() && ((b[2] - b[0]).min(b[3] - b[1]) < 2.0 * near || inside(&self.parts, p, self.odd)) {
            return true;
        }
        let reach = near + if self.line.is_some() { self.width / 2.0 } else { 0.0 };
        self.parts.iter().any(|s| s.windows(2).any(|w| distance(p, w[0], w[1]) <= reach))
    }
}

fn written(k: &[usize]) -> String {
    k.iter().map(|k| k.to_string()).collect::<Vec<_>>().join("/")
}

fn inside(parts: &[Vec<Pt>], p: Pt, odd: bool) -> bool {
    let (mut wind, mut cross) = (0, 0);
    for s in parts {
        for k in 0..s.len() {
            let (a, b) = (s[k], s[(k + 1) % s.len()]);
            if (a.1 > p.1) != (b.1 > p.1) && p.0 < (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) + a.0 {
                cross += 1;
                wind += if b.1 > a.1 { 1 } else { -1 };
            }
        }
    }
    if odd { cross % 2 == 1 } else { wind != 0 }
}

fn distance(p: Pt, a: Pt, b: Pt) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let l = dx * dx + dy * dy;
    let t = if l > 0.0 { (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / l).clamp(0.0, 1.0) } else { 0.0 };
    (p.0 - a.0 - t * dx).hypot(p.1 - a.1 - t * dy)
}

/// The path being built: its corners in the page's space.
#[derive(Default)]
struct Pen {
    from: Option<usize>,
    parts: Vec<Vec<Pt>>,
    at: Pt,
    start: Pt,
    clips: bool,
}

impl Pen {
    fn go(&mut self, m: Mat, p: Pt) {
        if let Some(s) = self.parts.last_mut() {
            s.push(at(m, p));
        }
        self.at = p;
    }

    fn take(&mut self, i: &Inst, m: Mat) {
        let a = &i.args;
        let p = |k: usize| (num(a, k), num(a, k + 1));
        match i.op.as_str() {
            "m" => {
                self.parts.push(vec![at(m, p(0))]);
                (self.at, self.start) = (p(0), p(0));
            }
            "l" => self.go(m, p(0)),
            "c" | "v" | "y" => {
                let s = self.at;
                let (b, c, d) = match i.op.as_str() {
                    "c" => (p(0), p(2), p(4)),
                    "v" => (s, p(0), p(2)),
                    _ => (p(0), p(2), p(2)),
                };
                for k in 1..=10 {
                    let t = f64::from(k) / 10.0;
                    let u = 1.0 - t;
                    let w = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
                    self.go(m, (w[0] * s.0 + w[1] * b.0 + w[2] * c.0 + w[3] * d.0, w[0] * s.1 + w[1] * b.1 + w[2] * c.1 + w[3] * d.1));
                }
            }
            "h" => {
                let s = self.start;
                self.go(m, s);
            }
            _ => {
                let (x, y, w, h) = (num(a, 0), num(a, 1), num(a, 2), num(a, 3));
                self.parts.push([(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)].map(|p| at(m, p)).to_vec());
                (self.at, self.start) = ((x, y), (x, y));
            }
        }
    }
}

fn is_path(o: &str) -> bool {
    matches!(o, "m" | "l" | "c" | "v" | "y" | "h" | "re")
}

/// Which setting an instruction changes (a later one of the kind takes its place).
fn setting(o: &str) -> Option<&'static str> {
    Some(match o {
        "w" => "w",
        "J" => "J",
        "j" => "j",
        "M" => "M",
        "d" => "d",
        "ri" => "ri",
        "i" => "i",
        "cm" => "cm",
        "gs" => "gs",
        "g" | "rg" | "k" | "cs" => "fill",
        "sc" | "scn" => "fill2",
        "G" | "RG" | "K" | "CS" => "line",
        "SC" | "SCN" => "line2",
        "Tc" => "Tc",
        "Tw" => "Tw",
        "Tz" => "Tz",
        "TL" => "TL",
        "Tf" => "Tf",
        "Tr" => "Tr",
        "Ts" => "Ts",
        _ => return None,
    })
}

fn keep(list: &mut Vec<Kept>, kind: &'static str, i: usize) {
    if !matches!(kind, "cm" | "gs") {
        list.retain(|k| k.kind != kind && !(kind == "fill" && k.kind == "fill2") && !(kind == "line" && k.kind == "line2"));
    }
    list.push(Kept { kind, from: i, to: i });
}

fn cmyk(a: &[Obj]) -> [f64; 3] {
    let k = 1.0 - num(a, 3);
    [(1.0 - num(a, 0)) * k, (1.0 - num(a, 1)) * k, (1.0 - num(a, 2)) * k]
}

/// The colour `sc`/`scn` sets in the space named `cs`.
fn ink(m: &Model, res: &Dict, cs: &[u8], a: &[Obj]) -> Ink {
    if let Some(Obj::Name(p)) = a.last() {
        return Ink::Pattern(p.clone());
    }
    let parts = match cs {
        b"DeviceGray" | b"G" | b"CalGray" => 1,
        b"DeviceRGB" | b"RGB" => 3,
        b"DeviceCMYK" | b"CMYK" => 4,
        _ => {
            let def = res_entry(m, res, "ColorSpace", cs);
            let arr = def.as_ref().map(|o| m.resolve(o)).and_then(|o| o.as_array());
            match arr.and_then(|a| Some((m.resolve(a.first()?), a.get(1)))) {
                Some((Obj::Name(k), _)) if k == b"CalRGB" => 3,
                Some((Obj::Name(k), _)) if k == b"CalGray" => 1,
                Some((Obj::Name(k), Some(p))) if k == b"ICCBased" => m.rdict(p).and_then(|d| m.rnum(d.get("N"))).unwrap_or(0.0) as i32,
                _ => 0,
            }
        }
    };
    match parts {
        1 => Ink::Plain([num(a, 0); 3]),
        3 => Ink::Plain([num(a, 0), num(a, 1), num(a, 2)]),
        4 => Ink::Plain(cmyk(a)),
        _ => Ink::Other,
    }
}

/// The form drawing a `Do` shows: its object and dictionary.
fn form_of<'a>(m: &'a Model, res: &Dict, i: &Inst) -> Option<(u32, &'a Dict)> {
    let Some(Obj::Name(nm)) = i.args.first() else { return None };
    let id = res_entry(m, res, "XObject", nm)?.as_ref_id()?;
    let d = m.dict(id)?;
    d.is_type("Subtype", "Form").then_some((id, d))
}

fn matrix(m: &Model, d: &Dict) -> Mat {
    m.rarray(d.get("Matrix")).and_then(|a| mat(&a.iter().map(|o| m.resolve(o).clone()).collect::<Vec<_>>())).unwrap_or(ID)
}

struct Walk<'a> {
    m: &'a Model,
    /// Keeps what is in force at each shape (needed to draw it elsewhere).
    states: bool,
    /// Pictures, form drawings and text objects count too, each as one thing.
    things: bool,
    out: Vec<Shape>,
    /// Instructions read so far: a stop for files made to be endless.
    read: usize,
}

impl Walk<'_> {
    /// `outer`: from the stream's space to the page's; `start`: what is in force where the stream begins.
    fn run(&mut self, insts: &[Inst], res: &Dict, outer: Mat, start: &Level, path: &[usize]) {
        self.read += insts.len();
        let mut st = vec![Level { ctm: outer, kept: Vec::new(), ..start.clone() }];
        let mut pen = Pen::default();
        let mut text = None;
        for (k, i) in insts.iter().enumerate() {
            let a = &i.args;
            let o = i.op.as_str();
            let top = st.len() - 1;
            if is_path(o) {
                if pen.from.is_none() {
                    pen.from = Some(k);
                }
                pen.take(i, st[top].ctm);
                continue;
            }
            let levels = |st: &[Level]| if self.states { st.iter().map(|l| l.kept.clone()).collect() } else { Vec::new() };
            let key = || path.iter().copied().chain([k]).collect::<Key>();
            if let Some((fill, line, odd, _)) = paints(o) {
                let pen = std::mem::take(&mut pen);
                let Some(from) = pen.from else { continue };
                if (fill || line) && text.is_none() {
                    let levels = levels(&st);
                    let s = &st[top];
                    self.out.push(Shape {
                        key: key(),
                        from,
                        ctm: s.ctm,
                        outer,
                        parts: pen.parts.clone(),
                        fill: fill.then(|| s.fill.clone()),
                        line: line.then(|| s.line.clone()),
                        odd,
                        width: s.width * size_of(s.ctm),
                        clip: s.clip,
                        kind: Kind::Path,
                        levels,
                    });
                }
                if pen.clips {
                    let s = &mut st[top];
                    let b = around(pen.parts.iter().flatten().copied()).unwrap_or([0.0; 4]);
                    s.clip = Some(s.clip.map_or(b, |c| cut(c, b)));
                    s.kept.push(Kept { kind: "W", from, to: k });
                }
                continue;
            }
            if o == "sh" {
                let levels = levels(&st);
                let s = &st[top];
                let fill = Some(Ink::Pattern(Vec::new()));
                self.out.push(Shape { key: key(), from: k, ctm: s.ctm, outer, parts: Vec::new(), fill, line: None, odd: false, width: 0.0, clip: s.clip, kind: Kind::Blend, levels });
                continue;
            }
            if self.things && (o == "Do" || o == "BI" || o == "ET") {
                let levels = levels(&st);
                let s = &st[top];
                let form = form_of(self.m, res, i);
                let b = match (&form, o) {
                    (Some((_, d)), _) => self.m.rect(d.get("BBox")).map(|b| mapped(b, mul(matrix(self.m, d), s.ctm))),
                    (None, "ET") => Some([0.0; 4]),
                    _ => Some(mapped([0.0, 0.0, 1.0, 1.0], s.ctm)),
                };
                let from = if o == "ET" { text.take().unwrap_or(k) } else { k };
                if let Some(b) = b.filter(|_| text.is_none()) {
                    let parts = vec![vec![(b[0], b[1]), (b[2], b[3])]];
                    self.out.push(Shape { key: key(), from, ctm: s.ctm, outer, parts, fill: None, line: None, odd: false, width: 0.0, clip: s.clip, kind: Kind::Thing, levels });
                }
                continue;
            }
            let s = &mut st[top];
            if let Some(kind) = setting(o) {
                keep(&mut s.kept, kind, k);
            }
            match o {
                "W" | "W*" => pen.clips = true,
                "q" => {
                    let l = Level { kept: Vec::new(), ..s.clone() };
                    st.push(l);
                }
                "Q" if top > 0 => {
                    st.pop();
                }
                "cm" => {
                    if let Some(mx) = mat(a) {
                        s.ctm = mul(mx, s.ctm);
                    }
                }
                "w" => s.width = num(a, 0),
                "gs" => {
                    let g = a.first().and_then(|o| if let Obj::Name(nm) = o { res_entry(self.m, res, "ExtGState", nm) } else { None });
                    if let Some(w) = g.as_ref().and_then(|g| self.m.rdict(g)).and_then(|d| self.m.rnum(d.get("LW"))) {
                        s.width = w;
                    }
                }
                "g" => s.fill = Ink::Plain([num(a, 0); 3]),
                "G" => s.line = Ink::Plain([num(a, 0); 3]),
                "rg" => s.fill = Ink::Plain([num(a, 0), num(a, 1), num(a, 2)]),
                "RG" => s.line = Ink::Plain([num(a, 0), num(a, 1), num(a, 2)]),
                "k" => s.fill = Ink::Plain(cmyk(a)),
                "K" => s.line = Ink::Plain(cmyk(a)),
                "cs" | "CS" => {
                    if let Some(Obj::Name(nm)) = a.first() {
                        s.spaces[usize::from(o == "CS")] = nm.clone();
                        *(if o == "cs" { &mut s.fill } else { &mut s.line }) = Ink::Plain([0.0; 3]);
                    }
                }
                "sc" | "scn" => s.fill = ink(self.m, res, &s.spaces[0], a),
                "SC" | "SCN" => s.line = ink(self.m, res, &s.spaces[1], a),
                "BT" => text = Some(k),
                "ET" => text = None,
                "Do" if path.len() < DEPTH && self.read < 3_000_000 => {
                    let Some((id, d)) = form_of(self.m, res, i) else { continue };
                    let Some(Obj::Stream(f)) = self.m.get(id) else { continue };
                    let Some(data) = crate::filters::decode(self.m, f) else { continue };
                    let space = mul(matrix(self.m, d), s.ctm);
                    let own = d.get("Resources").and_then(|o| self.m.rdict(o)).unwrap_or(res).clone();
                    let mut l = s.clone();
                    if let Some(b) = self.m.rect(d.get("BBox")) {
                        let b = mapped(b, space);
                        l.clip = Some(l.clip.map_or(b, |c| cut(c, b)));
                    }
                    self.run(&parse(&data), &own, space, &l, &key());
                }
                _ => {}
            }
        }
    }
}

fn resources(m: &Model, page: u32) -> Dict {
    m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default()
}

fn scan(m: &Model, page: u32, states: bool, things: bool) -> Result<(Vec<Inst>, Vec<Shape>), String> {
    let insts = parse(&page_content(m, page)?);
    let black = Ink::Plain([0.0; 3]);
    let gray = b"DeviceGray".to_vec();
    let start = Level { ctm: ID, fill: black.clone(), line: black, spaces: [gray.clone(), gray], width: 1.0, clip: Some(View::of(m, page).bx), kept: Vec::new() };
    let mut w = Walk { m, states, things, out: Vec::new(), read: 0 };
    w.run(&insts, &resources(m, page), ID, &start, &[]);
    Ok((insts, w.out))
}

/// `pdf.shapes { id, page, at?: [x, y], near?, rect?: [x, y, w, h], keys?, back? }`: the page's drawings, the last
/// drawn (on top) first; those under a point, wholly within a rectangle, or with the keys given.
/// What covers the whole page (its colour) is left out unless `back`.
pub fn read(m: &Model, v: &Value) -> Result<Vec<Value>, String> {
    let page = *m.pages.get(crate::edit::usize_arg(v, "page")?).ok_or("page out of range")?;
    let (_, shapes) = scan(m, page, false, false)?;
    let view = View::of(m, page);
    let list = |k: &str| v.get(k).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect::<Vec<f64>>());
    let point = list("at").filter(|a| a.len() == 2).map(|a| view.to_user(a[0], a[1]));
    let frame = list("rect").filter(|r| r.len() == 4);
    let keys: Option<Vec<&str>> = v.get("keys").and_then(|k| k.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect());
    let near = crate::edit::f64_arg(v, "near", 3.0);
    let back = v.get("back").and_then(|b| b.as_bool()).unwrap_or(false);
    let (vw, vh) = view.size();
    let mut out = Vec::new();
    for s in shapes.iter().rev() {
        if point.is_some_and(|p| !s.hit(p, near)) || keys.as_ref().is_some_and(|k| !k.contains(&s.key().as_str())) {
            continue;
        }
        let Some(b) = s.bounds() else { continue };
        let r = view.rect_to_view(b);
        let whole = r[2] > vw * 0.97 && r[3] > vh * 0.97;
        let within = |f: &Vec<f64>| r[0] >= f[0] - 0.5 && r[1] >= f[1] - 0.5 && r[0] + r[2] <= f[0] + f[2] + 0.5 && r[1] + r[3] <= f[1] + f[3] + 0.5;
        if whole && !back && keys.is_none() || frame.as_ref().is_some_and(|f| !within(f)) {
            continue;
        }
        out.push(json!({
            "key": s.key(),
            "rect": r.map(r2),
            "kind": if s.kind == Kind::Blend { "blend" } else if s.fill.is_none() { "line" } else { "area" },
            "fill": s.fill.as_ref().map(Ink::json),
            "stroke": s.line.as_ref().map(Ink::json),
            "width": r2(s.width),
        }));
    }
    Ok(out)
}

/// The drawings named in `keys`.
fn keys_of(v: &Value) -> Result<Vec<Key>, String> {
    let mut keys: Vec<Key> = Vec::new();
    for k in v.get("keys").and_then(|k| k.as_array()).ok_or("keys missing")?.iter().filter_map(|k| k.as_str()) {
        let k = k.split('/').map(|x| x.parse().map_err(|_| format!("no drawing {k} on the page"))).collect::<Result<Key, _>>()?;
        if !keys.contains(&k) {
            keys.push(k);
        }
    }
    Ok(keys)
}

/// What `editShapes` does to a drawing.
struct Change {
    /// In the page's space.
    place: Option<Mat>,
    /// `Some(None)`: taken away.
    fill: Option<Option<[f64; 3]>>,
    line: Option<Option<[f64; 3]>>,
    width: Option<f64>,
    remove: bool,
}

/// `editShapes { page, keys, from?, rect?, angle?, fill?, stroke?, width?, remove? }`: the drawings go from the box
/// `from` to the box `rect` (turned by `angle` degrees clockwise), take colours (`"none"`: without one) and a line
/// width in points, or go. The new keys come back in the notes of the reply.
pub fn edit(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = crate::edit::usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let keys = keys_of(v)?;
    let four = |k: &str| -> Result<Option<Box4>, String> {
        let Some(a) = v.get(k) else { return Ok(None) };
        let a: Vec<f64> = a.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
        Box4::try_from(a).map(Some).map_err(|_| format!("editShapes.{k} must be [x, y, w, h]"))
    };
    let color = |k: &str| -> Result<Option<Option<[f64; 3]>>, String> {
        Ok(match v.get(k).and_then(|c| c.as_str()) {
            None => None,
            Some("none") => Some(None),
            Some(c) => Some(Some(parse_color(c).ok_or_else(|| format!("editShapes.{k}: not a colour"))?)),
        })
    };
    let place = match (four("from")?, four("rect")?) {
        (Some(f), Some(t)) => Some(placing(&View::of(m, page), f, t, crate::edit::f64_arg(v, "angle", 0.0))),
        (None, None) => None,
        _ => return Err("editShapes needs both from and rect".into()),
    };
    let width = v.get("width").and_then(|w| w.as_f64()).filter(|w| *w >= 0.0);
    let ch = Change { place, fill: color("fill")?, line: color("stroke")?, width, remove: v.get("remove").and_then(|r| r.as_bool()).unwrap_or(false) };
    let (insts, shapes) = scan(m, page, true, false)?;
    let all: HashMap<Key, Shape> = shapes.into_iter().map(|s| (s.key.clone(), s)).collect();
    if let Some(k) = keys.iter().find(|k| !all.contains_key(*k)) {
        return Err(format!("no drawing {} on the page", written(k)));
    }
    let mut res = resources(m, page);
    let mut job = Job { m, all: &all, ch: &ch, made: HashMap::new() };
    let (out, _) = job.stream(&insts, &mut res, &keys, 0, None)?;
    let now: Vec<String> = keys.iter().filter_map(|k| job.made.get(k)).map(|k| written(k)).collect();
    set_page_content(m, page, &serialize(&out));
    if let Some(d) = m.dict_mut(page) {
        d.set("Resources", res);
    }
    m.notes.push(json!({ "op": "editShapes", "page": pi, "keys": now }));
    Ok(())
}

/// Everything the page draws itself that stands in the box `frame` (as the page is seen) goes down by `dy`:
/// pictures, drawings, text; text objects that only partly stand there line by line. What reaches out of the
/// box at its sides or below stays.
pub fn shift(m: &mut Model, pi: usize, frame: Box4, dy: f64) -> Result<(), String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let place = placing(&view, [0.0, 0.0, 10.0, 10.0], [0.0, dy, 10.0, 10.0], 0.0);
    let (insts, shapes) = scan(m, page, true, true)?;
    let (shows, _) = crate::cstream::walk(m, page, &insts);
    let stands = |s: &crate::cstream::Show| {
        let (x, y) = view.to_view(s.matrix[4], s.matrix[5]);
        x >= frame[0] && x <= frame[2] && y >= frame[1] && y <= frame[3]
    };
    let mut keys: Vec<Key> = Vec::new();
    let mut all: HashMap<Key, Shape> = HashMap::new();
    let mut split: HashMap<usize, Mat> = HashMap::new();
    for s in shapes {
        let end = s.key[0];
        let go = if insts[end].op == "ET" {
            let mine: Vec<_> = shows.iter().filter(|w| w.index > s.from && w.index < end).collect();
            let n = mine.iter().filter(|w| stands(w)).count();
            if n > 0 && n < mine.len() {
                for w in mine {
                    let tm = invert(w.ctm).map(|i| mul(w.matrix, i)).unwrap_or(ID);
                    let to = invert(w.ctm).filter(|_| stands(w)).map(|i| mul(mul(w.matrix, place), i)).unwrap_or(tm);
                    split.insert(w.index, to);
                }
            }
            n > 0 && n == shows.iter().filter(|w| w.index > s.from && w.index < end).count()
        } else {
            s.bounds().map(|b| view.rect_to_view(b)).is_some_and(|r| r[0] >= frame[0] && r[1] >= frame[1] && r[0] + r[2] <= frame[2] && r[1] + r[3] <= frame[3])
        };
        if go {
            keys.push(s.key.clone());
            all.insert(s.key.clone(), s);
        }
    }
    // Text objects that stay partly: every piece of text gets its own place.
    let (mut body, mut map, mut inside) = (Vec::with_capacity(insts.len()), Vec::with_capacity(insts.len()), false);
    let ends: Vec<(usize, usize)> = {
        let (mut v, mut from) = (Vec::new(), None);
        for (k, i) in insts.iter().enumerate() {
            match i.op.as_str() {
                "BT" => from = Some(k),
                "ET" => v.extend(from.take().filter(|f| (*f..k).any(|x| split.contains_key(&x))).map(|f| (f, k))),
                _ => {}
            }
        }
        v
    };
    for (k, i) in insts.iter().enumerate() {
        map.push(body.len());
        if ends.iter().any(|e| e.0 == k) {
            inside = true;
        } else if ends.iter().any(|e| e.1 == k) {
            inside = false;
        }
        if !inside {
            body.push(i.clone());
            continue;
        }
        let put = split.get(&k).map(|t| op("Tm", t.iter().map(|v| Obj::Real(*v)).collect()));
        match i.op.as_str() {
            "Td" | "Tm" | "T*" => {}
            "TD" => body.push(op("TL", vec![Obj::Real(-num(&i.args, 1))])),
            "'" | "\"" => {
                if let (true, [w, c, _]) = (i.op == "\"", i.args.as_slice()) {
                    body.push(op("Tw", vec![w.clone()]));
                    body.push(op("Tc", vec![c.clone()]));
                }
                body.extend(put);
                body.push(op("Tj", i.args.last().cloned().into_iter().collect()));
            }
            _ => {
                body.extend(put);
                body.push(i.clone());
            }
        }
    }
    // The numbers of the instructions after that.
    let keys: Vec<Key> = keys.iter().map(|k| vec![map[k[0]]]).collect();
    let all: HashMap<Key, Shape> = all
        .into_values()
        .map(|mut s| {
            s.key = vec![map[s.key[0]]];
            s.from = map[s.from];
            for k in s.levels.iter_mut().flatten() {
                (k.from, k.to) = (map[k.from], map[k.to]);
            }
            (s.key.clone(), s)
        })
        .collect();
    let ch = Change { place: Some(place), fill: None, line: None, width: None, remove: false };
    let mut res = resources(m, page);
    let mut job = Job { m, all: &all, ch: &ch, made: HashMap::new() };
    let (out, _) = job.stream(&body, &mut res, &keys, 0, None)?;
    set_page_content(m, page, &serialize(&out));
    if let Some(d) = m.dict_mut(page) {
        d.set("Resources", res);
    }
    Ok(())
}

/// Whether the drawing is held back by a clipping path or a mask, which a move has to take along
/// (in a form drawing, its box holds everything back).
fn held(s: &Shape, form: bool) -> bool {
    form || s.kind == Kind::Blend || s.levels.iter().flatten().any(|k| k.kind == "W" || k.kind == "gs")
}

struct Job<'a> {
    m: &'a mut Model,
    all: &'a HashMap<Key, Shape>,
    ch: &'a Change,
    /// Old key → new key.
    made: HashMap<Key, Key>,
}

/// The stream a drawing is written in.
struct Place<'a> {
    insts: &'a [Inst],
    /// The box of the form drawing it is.
    bbox: Option<Box4>,
    /// The whole stream lies in one more `q … Q`.
    wrapped: bool,
}

impl Job<'_> {
    /// The instructions of a stream with the drawings `keys` (which share their first `depth` numbers) changed.
    /// `bbox`: the box of the form drawing it is. The second value is the box that has room for what was moved.
    fn stream(&mut self, insts: &[Inst], res: &mut Dict, keys: &[Key], depth: usize, bbox: Option<Box4>) -> Result<(Vec<Inst>, Option<Box4>), String> {
        let mut mine: HashMap<usize, &Key> = HashMap::new(); // first instruction → key
        let mut deeper: HashMap<usize, Vec<Key>> = HashMap::new();
        for k in keys {
            if k.len() == depth + 1 {
                mine.insert(self.all[k].from, k);
            } else {
                deeper.entry(k[depth]).or_default().push(k.clone());
            }
        }
        let mut out: Vec<Inst> = Vec::with_capacity(insts.len() + 32);
        let mut room = bbox;
        // Something is drawn outside the states it stood in: the whole stream then lies in one more state.
        let wrapped = !self.ch.remove && self.ch.place.is_some() && mine.values().any(|k| held(&self.all[*k], bbox.is_some()));
        let spot = Place { insts, bbox, wrapped };
        if wrapped {
            out.push(op("q", vec![]));
            if let Some(b) = bbox {
                clip_to(&mut out, b);
            }
        }
        let mut open = 0usize;
        let mut k = 0;
        while k < insts.len() {
            let i = &insts[k];
            if let Some(&key) = mine.get(&k) {
                let end = key[depth];
                if let Some(p) = self.draw(&mut out, &insts[k..=end], &self.all[key], res, &spot, &mut room) {
                    self.made.insert(key.clone(), key[..depth].iter().copied().chain([p]).collect());
                }
                k = end + 1;
                continue;
            }
            if let Some(inner) = deeper.get(&k) {
                let cannot = "the drawing cannot be changed";
                let (id, d) = form_of(self.m, res, i).ok_or(cannot)?;
                let mut d = d.clone();
                let Some(Obj::Stream(f)) = self.m.get(id).cloned() else { return Err(cannot.into()) };
                let data = crate::filters::decode(self.m, &f).ok_or(cannot)?;
                // Without resources of its own a form uses those of where it is drawn.
                let mut own = d.get("Resources").and_then(|o| self.m.rdict(o)).cloned().unwrap_or_else(|| res.clone());
                let b = self.m.rect(d.get("BBox"));
                let (body, b2) = self.stream(&parse(&data), &mut own, inner, depth + 1, b)?;
                for x in ["Length", "Filter", "DecodeParms"] {
                    d.remove(x);
                }
                d.set("Resources", own);
                if let Some(b) = b2 {
                    d.set("BBox", nums(&b));
                }
                // A copy: the drawing may be shown in other places too.
                let copy = self.m.add(flate_stream(d, &serialize(&body)));
                let nm = add_res(self.m, res, "XObject", "OmniFm", Obj::Ref(copy));
                for a in inner {
                    if let Some(x) = self.made.get_mut(a) {
                        x[depth] = out.len();
                    }
                }
                out.push(op("Do", vec![Obj::Name(nm)]));
                k += 1;
                continue;
            }
            k += 1;
            match i.op.as_str() {
                "q" => open += 1,
                // One too many: it would end the state put around the stream.
                "Q" if open == 0 && wrapped => continue,
                "Q" => open = open.saturating_sub(1),
                _ => {}
            }
            out.push(i.clone());
        }
        if wrapped {
            out.extend((0..=open).map(|_| op("Q", vec![])));
        }
        Ok((out, room))
    }

    /// Puts the changed drawing out; → the number of its painting instruction.
    fn draw(&mut self, out: &mut Vec<Inst>, path: &[Inst], s: &Shape, res: &mut Dict, at: &Place<'_>, room: &mut Option<Box4>) -> Option<usize> {
        let last = path.last()?;
        let body = &path[..path.len() - 1];
        let clips = body.iter().any(|i| matches!(i.op.as_str(), "W" | "W*"));
        // Settings written between the corners of a path go on for what follows.
        let stray: Vec<Inst> = body.iter().filter(|i| setting(&i.op).is_some()).cloned().collect();
        let after = |out: &mut Vec<Inst>| {
            out.extend(stray.iter().cloned());
            if clips {
                out.extend(body.iter().filter(|i| setting(&i.op).is_none()).cloned());
                out.push(op("n", vec![]));
            }
        };
        if self.ch.remove {
            after(out);
            return None;
        }
        let back = invert(s.outer)?;
        // The move, and where the drawing stands, in the space of this stream.
        let place = self.ch.place.map(|d| mul(mul(s.outer, d), back));
        let here = mul(s.ctm, back);
        let free = at.wrapped && place.is_some() && held(s, at.bbox.is_some());
        let replay = |out: &mut Vec<Inst>, l: &[Kept]| {
            for k in l {
                // Of a path that painted and clipped only the clipping counts.
                out.extend(at.insts[k.from..=k.to].iter().map(|i| if k.kind == "W" && paints(&i.op).is_some() { op("n", vec![]) } else { i.clone() }));
            }
        };
        if free {
            let d = place?;
            out.extend((0..s.levels.len()).map(|_| op("Q", vec![])));
            out.push(op("q", vec![]));
            out.push(cm(d));
            if let Some(b) = at.bbox {
                // The box the drawing lay in goes along, and the form's becomes wide enough for both.
                clip_to(out, b);
                let c = mapped(b, d);
                *room = room.map(|r| [r[0].min(c[0]), r[1].min(c[1]), r[2].max(c[2]), r[3].max(c[3])]);
            }
            s.levels.iter().for_each(|l| replay(out, l));
        } else {
            out.push(op("q", vec![]));
            if let Some(d) = place {
                out.push(cm(mul(mul(here, d), invert(here)?)));
            }
        }
        if s.kind != Kind::Thing {
            out.extend(stray.iter().cloned());
        }
        // A pattern stands still while what it fills moves: a copy of it moves along.
        if let Some(d) = place {
            for (ink, cs, scn, new) in [(&s.fill, "cs", "scn", &self.ch.fill), (&s.line, "CS", "SCN", &self.ch.line)] {
                let Some(Ink::Pattern(nm)) = ink.as_ref().filter(|_| new.is_none() && s.kind == Kind::Path) else { continue };
                let Some(old) = res_entry(self.m, res, "Pattern", nm) else { continue };
                let mut pat = self.m.resolve(&old).clone();
                let Some(pd) = pat.as_dict_mut() else { continue };
                let mx = matrix(self.m, pd);
                pd.set("Matrix", nums(&mul(mx, d)));
                let id = self.m.add(pat);
                let new = add_res(self.m, res, "Pattern", "OmniPat", Obj::Ref(id));
                out.push(op(cs, vec![name("Pattern")]));
                out.push(op(scn, vec![Obj::Name(new)]));
            }
        }
        let paint = |c: [f64; 3], line: bool| parse(rgb_op(c, line).as_bytes());
        if s.kind == Kind::Thing {
            out.extend(path.iter().cloned());
        } else if s.kind == Kind::Blend {
            match self.ch.fill {
                Some(Some(c)) => {
                    // One colour where the blend was seen.
                    out.extend(paint(c, false));
                    out.push(cm(mul(back, invert(here)?)));
                    out.push(rect_op(s.clip?));
                    out.push(op("f", vec![]));
                }
                Some(None) => out.push(op("n", vec![])),
                None => out.push(last.clone()),
            }
        } else {
            let (mut fill, mut line, odd, close) = paints(&last.op)?;
            if let Some(c) = self.ch.fill {
                fill = c.is_some();
                out.extend(c.map(|c| paint(c, false)).unwrap_or_default());
            }
            let mut w = self.ch.width;
            if let Some(c) = self.ch.line {
                if c.is_some() && !line {
                    w = w.or(Some(1.0));
                }
                line = c.is_some();
                out.extend(c.map(|c| paint(c, true)).unwrap_or_default());
            }
            if let Some(w) = w {
                let k = size_of(mul(s.ctm, self.ch.place.unwrap_or(ID)));
                out.push(op("w", vec![Obj::Real(if k > 1e-9 { w / k } else { w })]));
            }
            out.extend(body.iter().filter(|i| is_path(&i.op)).cloned());
            out.push(op(painter(fill, line, odd, close), vec![]));
        }
        let spot = out.len() - 1;
        out.push(op("Q", vec![]));
        if free {
            // Back into the states the rest of the stream counts on.
            for (k, l) in s.levels.iter().enumerate() {
                out.push(op("q", vec![]));
                if let (0, Some(b)) = (k, at.bbox) {
                    clip_to(out, b);
                }
                replay(out, l);
            }
        }
        after(out);
        Some(spot)
    }
}
