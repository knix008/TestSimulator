//! Redaction that takes things out: the letters, pictures (or the part of them), drawings, notes and
//! form fields inside the marked areas leave the file; a box is drawn where they were.
//!
//! The page's drawing is followed instruction by instruction, into the forms it uses (a form used by
//! several pages is copied first). Afterwards the page is read again: when a letter is still found in a
//! marked area, the page is replaced by a picture of itself with the areas painted over.

use crate::content::{n, parse_color, rgb_op};
use crate::cstream::{mul, page_content, parse, serialize, set_page_content, FontCodec, Inst, Mat};
use crate::edit::{cm, overlay, usize_arg};
use crate::geom::View;
use crate::obj::{flate_stream, name, Dict, Model, Obj, Stream};
use crate::pixels::{self, Pixels};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

type Quad = [(f64, f64); 4];

const ID: Mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

fn at(m: Mat, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

fn quad(m: Mat, b: [f64; 4]) -> Quad {
    [at(m, b[0], b[1]), at(m, b[2], b[1]), at(m, b[2], b[3]), at(m, b[0], b[3])]
}

/// Whether two convex four-sided shapes share more than an edge (separating axes).
fn overlap(a: &Quad, b: &Quad) -> bool {
    for s in [a, b] {
        for i in 0..4 {
            let (p, q) = (s[i], s[(i + 1) % 4]);
            let (nx, ny) = (q.1 - p.1, p.0 - q.0);
            if nx.abs() + ny.abs() < 1e-9 {
                continue;
            }
            let span = |t: &Quad| t.iter().map(|v| v.0 * nx + v.1 * ny).fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(v), hi.max(v)));
            let ((a0, a1), (b0, b1)) = (span(a), span(b));
            let eps = 1e-6 * (nx.abs() + ny.abs());
            if a1 <= b0 + eps || b1 <= a0 + eps {
                return false;
            }
        }
    }
    true
}

fn rect_quad(r: &[f64; 4]) -> Quad {
    [(r[0], r[1]), (r[2], r[1]), (r[2], r[3]), (r[0], r[3])]
}

fn bounds(q: &Quad) -> [f64; 4] {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for p in q {
        x0 = x0.min(p.0);
        y0 = y0.min(p.1);
        x1 = x1.max(p.0);
        y1 = y1.max(p.1);
    }
    [x0, y0, x1, y1]
}

fn inside(r: &[f64; 4], b: &[f64; 4]) -> bool {
    b[0] >= r[0] - 0.01 && b[1] >= r[1] - 0.01 && b[2] <= r[2] + 0.01 && b[3] <= r[3] + 0.01
}

pub(crate) fn invert(m: Mat) -> Option<Mat> {
    let d = m[0] * m[3] - m[1] * m[2];
    if d.abs() < 1e-12 {
        return None;
    }
    Some([m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d])
}

/// What is taken out.
#[derive(Clone)]
struct Zone {
    /// User-space areas [x0, y0, x1, y1].
    rects: Vec<[f64; 4]>,
    /// Every letter drawn invisibly, wherever it is (hidden text).
    hidden: bool,
    /// Only letters go (text editing): pictures, drawings and notes stay.
    text_only: bool,
    fill: [f64; 3],
}

impl Zone {
    fn hits(&self, q: &Quad) -> bool {
        self.rects.iter().any(|r| overlap(q, &rect_quad(r)))
    }
}

#[derive(Clone)]
struct State {
    ctm: Mat,
    font: Vec<u8>,
    size: f64,
    leading: f64,
    tc: f64,
    tw: f64,
    th: f64,
    rise: f64,
    mode: i64,
}

struct Cleaner<'a> {
    m: &'a mut Model,
    zone: Zone,
    removed: usize,
    /// Pictures already changed for this page: (object, matrix) → the new object.
    seen: HashMap<(u32, String), Option<u32>>,
}

fn num(o: Option<&Obj>) -> f64 {
    o.and_then(|o| o.as_f64()).unwrap_or(0.0)
}

fn mat(a: &[Obj]) -> Option<Mat> {
    (a.len() >= 6).then(|| [num(a.first()), num(a.get(1)), num(a.get(2)), num(a.get(3)), num(a.get(4)), num(a.get(5))])
}

fn inst(op: &str, args: Vec<Obj>) -> Inst {
    Inst { args, op: op.into(), raw: None }
}

/// A named resource: the entry itself (a reference or a direct object).
pub(crate) fn res_entry(m: &Model, res: &Dict, cat: &str, nm: &[u8]) -> Option<Obj> {
    m.rdict(res.get(cat)?)?.0.iter().find(|(k, _)| k == nm).map(|(_, v)| v.clone())
}

pub(crate) fn add_res(m: &Model, res: &mut Dict, cat: &str, prefix: &str, v: Obj) -> Vec<u8> {
    let mut sub = res.get(cat).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    let key = (1..).map(|i| format!("{prefix}{i}")).find(|k| !sub.contains(k)).expect("name");
    sub.set(&key, v);
    res.set(cat, sub);
    key.into_bytes()
}

enum Change {
    Keep,
    Drop,
    New(Vec<u8>),
}

impl Cleaner<'_> {
    /// Cleans one drawing; returns it and its resources when something had to go.
    fn run(&mut self, content: &[u8], res: &Dict, base: Mat, depth: u32) -> Option<(Vec<u8>, Dict)> {
        let before = self.removed;
        let insts = parse(content);
        let mut out: Vec<Inst> = Vec::with_capacity(insts.len());
        let mut res = res.clone();
        let mut s = State { ctm: base, font: Vec::new(), size: 0.0, leading: 0.0, tc: 0.0, tw: 0.0, th: 1.0, rise: 0.0, mode: 0 };
        let mut stack: Vec<State> = Vec::new();
        let (mut tm, mut tlm) = (ID, ID);
        let mut codecs: HashMap<Vec<u8>, FontCodec> = HashMap::new();
        // Where the path being built starts in `out`.
        let mut path: Option<usize> = None;
        for i in insts {
            let a = &i.args;
            match i.op.as_str() {
                "q" => stack.push(s.clone()),
                "Q" => {
                    if let Some(t) = stack.pop() {
                        s = t;
                    }
                }
                "cm" => {
                    if let Some(x) = mat(a) {
                        s.ctm = mul(x, s.ctm);
                    }
                }
                "gs" => {
                    // A graphics state may name a font too.
                    if let Some(Obj::Name(nm)) = a.first() {
                        let f = res_entry(self.m, &res, "ExtGState", nm).and_then(|o| self.m.rdict(&o).and_then(|d| self.m.rarray(d.get("Font"))).cloned());
                        if let Some([f, z]) = f.as_deref() {
                            s.size = num(Some(self.m.resolve(z)));
                            s.font = add_res(self.m, &mut res, "Font", "OmniGsF", f.clone());
                        }
                    }
                }
                "BT" => (tm, tlm) = (ID, ID),
                "Tf" if a.len() >= 2 => {
                    if let Obj::Name(nm) = &a[0] {
                        s.font = nm.clone();
                    }
                    s.size = num(a.get(1));
                }
                "TL" => s.leading = num(a.first()),
                "Tc" => s.tc = num(a.first()),
                "Tw" => s.tw = num(a.first()),
                "Tz" => s.th = num(a.first()) / 100.0,
                "Ts" => s.rise = num(a.first()),
                "Tr" => s.mode = num(a.first()) as i64,
                "Td" | "TD" => {
                    if i.op == "TD" {
                        s.leading = -num(a.get(1));
                    }
                    tlm = mul([1.0, 0.0, 0.0, 1.0, num(a.first()), num(a.get(1))], tlm);
                    tm = tlm;
                }
                "Tm" => {
                    if let Some(x) = mat(a) {
                        (tm, tlm) = (x, x);
                    }
                }
                "T*" => {
                    tlm = mul([1.0, 0.0, 0.0, 1.0, 0.0, -s.leading], tlm);
                    tm = tlm;
                }
                "Tj" | "TJ" | "'" | "\"" => {
                    if i.op == "\"" && a.len() >= 3 {
                        s.tw = num(a.first());
                        s.tc = num(a.get(1));
                    }
                    if i.op == "'" || i.op == "\"" {
                        tlm = mul([1.0, 0.0, 0.0, 1.0, 0.0, -s.leading], tlm);
                        tm = tlm;
                    }
                    if !codecs.contains_key(&s.font) {
                        let f = res_entry(self.m, &res, "Font", &s.font);
                        let d = f.as_ref().and_then(|o| self.m.rdict(o)).cloned().unwrap_or_else(|| crate::content::font_dict(false));
                        codecs.insert(s.font.clone(), FontCodec::of(self.m, &d));
                    }
                    let items: Vec<Obj> = match i.op.as_str() {
                        "TJ" => a.first().and_then(|o| o.as_array()).cloned().unwrap_or_default(),
                        _ => a.last().cloned().into_iter().collect(),
                    };
                    let (kept, gone) = self.show(&items, &codecs[&s.font], &s, &mut tm);
                    if gone > 0 {
                        self.removed += gone;
                        if i.op == "\"" {
                            out.push(inst("Tw", vec![Obj::Real(s.tw)]));
                            out.push(inst("Tc", vec![Obj::Real(s.tc)]));
                        }
                        if i.op == "'" || i.op == "\"" {
                            out.push(inst("T*", vec![]));
                        }
                        out.push(inst("TJ", vec![Obj::Array(kept)]));
                        continue;
                    }
                }
                "Do" => {
                    if let Some(Obj::Name(nm)) = a.first() {
                        match self.xobject(nm, &mut res, s.ctm, depth) {
                            Change::Keep => {}
                            Change::Drop => continue,
                            Change::New(key) => {
                                out.push(inst("Do", vec![Obj::Name(key)]));
                                continue;
                            }
                        }
                    }
                }
                "BI" if !self.zone.text_only && self.zone.hits(&quad(s.ctm, [0.0, 0.0, 1.0, 1.0])) => {
                    self.removed += 1;
                    // Kept as a picture of its own with the area painted over; dropped when it cannot be read.
                    if let Some(key) = i.raw.as_deref().and_then(|r| self.inline(r, &mut res, s.ctm)) {
                        out.push(inst("Do", vec![Obj::Name(key)]));
                    }
                    continue;
                }
                "m" | "re" | "l" | "c" | "v" | "y" | "h" => {
                    path.get_or_insert(out.len());
                }
                "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "S" | "s" | "n" => {
                    if let Some(from) = path.take() {
                        if i.op != "n" && !self.zone.text_only {
                            self.path(&mut out, from, s.ctm);
                        }
                        if out.len() == from {
                            // Nothing of the path is left; an empty one is painted with nothing.
                            out.push(inst("n", vec![]));
                            continue;
                        }
                    }
                }
                _ => {}
            }
            out.push(i);
        }
        if self.removed == before {
            return None;
        }
        // Replacement text of marked content says what was there.
        for i in out.iter_mut().filter(|i| matches!(i.op.as_str(), "BDC" | "DP")) {
            let Some(p) = i.args.get(1) else { continue };
            const SAYS: [&str; 3] = ["ActualText", "Alt", "E"];
            let mut d = match p {
                Obj::Dict(d) => d.clone(),
                Obj::Name(nm) => match res_entry(self.m, &res, "Properties", nm).and_then(|o| self.m.rdict(&o).cloned()) {
                    Some(d) if SAYS.iter().any(|k| d.contains(k)) => d,
                    _ => continue,
                },
                _ => continue,
            };
            for k in SAYS {
                d.remove(k);
            }
            if let Some(slot) = i.args.get_mut(1) {
                *slot = Obj::Dict(d);
            }
        }
        Some((serialize(&out), res))
    }

    /// The letters of one text instruction outside the areas, with the gaps kept.
    fn show(&self, items: &[Obj], codec: &FontCodec, s: &State, tm: &mut Mat) -> (Vec<Obj>, usize) {
        let mut out: Vec<Obj> = Vec::new();
        let mut gone = 0;
        let mut run: Vec<u8> = Vec::new();
        let mut skip = 0.0;
        let k = if s.size.abs() < 1e-9 { 0.0 } else { 1000.0 / s.size };
        for it in items {
            let Obj::Str(b) = it else {
                let v = num(Some(it));
                let d = -v / 1000.0 * s.size;
                *tm = mul(if codec.vertical { [1.0, 0.0, 0.0, 1.0, 0.0, d] } else { [1.0, 0.0, 0.0, 1.0, d * s.th, 0.0] }, *tm);
                if !run.is_empty() {
                    out.push(Obj::Str(std::mem::take(&mut run)));
                }
                skip += v;
                continue;
            };
            let mut p = 0;
            for c in codec.codes(b) {
                let bytes = &b[p.min(b.len())..(p + c.len).min(b.len())];
                p += c.len;
                let space = if c.len == 1 && c.code == 32 { s.tw } else { 0.0 };
                let w = if codec.vertical { -1000.0 } else { codec.code_width(&c) };
                let adv = w / 1000.0 * s.size + s.tc + space;
                let bx = if codec.vertical {
                    [-0.4 * s.size, -0.95 * s.size, 0.4 * s.size, -0.05 * s.size]
                } else {
                    // A little narrower than the letter, so that a neighbour only touched stays.
                    let (x0, x1) = (w / 1000.0 * s.size * 0.12 * s.th, w / 1000.0 * s.size * 0.88 * s.th);
                    [x0, s.rise - 0.1 * s.size, x1.max(x0 + 0.02), s.rise + 0.62 * s.size]
                };
                let hit = !self.zone.rects.is_empty() && self.zone.hits(&quad(mul(*tm, s.ctm), bx)) && (self.zone.text_only || !matches!(codec.code_text(&c).as_str(), " " | "\u{a0}"));
                if hit || (self.zone.hidden && s.mode == 3) {
                    gone += 1;
                    if !run.is_empty() {
                        out.push(Obj::Str(std::mem::take(&mut run)));
                    }
                    skip -= adv * k;
                } else {
                    if skip != 0.0 {
                        out.push(Obj::Real(skip));
                        skip = 0.0;
                    }
                    run.extend_from_slice(bytes);
                }
                *tm = mul(if codec.vertical { [1.0, 0.0, 0.0, 1.0, 0.0, adv] } else { [1.0, 0.0, 0.0, 1.0, adv * s.th, 0.0] }, *tm);
            }
        }
        if !run.is_empty() {
            out.push(Obj::Str(run));
        }
        if skip != 0.0 {
            out.push(Obj::Real(skip));
        }
        (out, gone)
    }

    /// Takes the parts of a path that lie wholly inside an area out of `out[from..]`.
    fn path(&mut self, out: &mut Vec<Inst>, from: usize, ctm: Mat) {
        if out[from..].iter().any(|i| matches!(i.op.as_str(), "W" | "W*")) {
            return; // The path also clips what follows.
        }
        let mut parts: Vec<(Vec<Inst>, [f64; 4])> = Vec::new();
        for i in out.drain(from..) {
            if matches!(i.op.as_str(), "m" | "re") || parts.is_empty() {
                parts.push((Vec::new(), [f64::MAX, f64::MAX, f64::MIN, f64::MIN]));
            }
            let (list, b) = parts.last_mut().expect("part");
            let v: Vec<f64> = i.args.iter().filter_map(|o| o.as_f64()).collect();
            let pts: Vec<(f64, f64)> = if i.op == "re" && v.len() >= 4 {
                vec![(v[0], v[1]), (v[0] + v[2], v[1]), (v[0] + v[2], v[1] + v[3]), (v[0], v[1] + v[3])]
            } else {
                v.chunks_exact(2).map(|c| (c[0], c[1])).collect()
            };
            for (x, y) in pts {
                let (x, y) = at(ctm, x, y);
                *b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
            }
            list.push(i);
        }
        for (list, b) in parts {
            if b[0] <= b[2] && self.zone.rects.iter().any(|r| inside(r, &b)) {
                self.removed += 1;
            } else {
                out.extend(list);
            }
        }
    }

    fn inline(&mut self, raw: &[u8], res: &mut Dict, ctm: Mat) -> Option<Vec<u8>> {
        let s = inline_image(self.m, raw, res)?;
        let id = self.m.add(s);
        match self.picture(id, res, ctm) {
            Change::New(k) => Some(k),
            Change::Keep => Some(add_res(self.m, res, "XObject", "OmniR", Obj::Ref(id))),
            Change::Drop => None,
        }
    }

    fn picture(&mut self, id: u32, res: &mut Dict, ctm: Mat) -> Change {
        let q = quad(ctm, [0.0, 0.0, 1.0, 1.0]);
        if self.zone.text_only || self.zone.rects.is_empty() || !self.zone.hits(&q) {
            return Change::Keep;
        }
        let b = bounds(&q);
        self.removed += 1;
        if self.zone.rects.iter().any(|r| inside(r, &b)) {
            return Change::Drop;
        }
        let key = (id, format!("{ctm:?}"));
        let new = match self.seen.get(&key) {
            Some(n) => *n,
            None => {
                let pixels = pixels::decode(self.m, id, Some(res));
                let n = pixels.map(|mut p| {
                    paint_over(&mut p, ctm, &self.zone);
                    let mut s = pixels::encode(self.m, &p);
                    if let Some(oc) = self.m.dict(id).and_then(|d| d.get("OC")).cloned() {
                        s.dict.set("OC", oc);
                    }
                    self.m.add(s)
                });
                self.seen.insert(key, n);
                n
            }
        };
        // A picture that cannot be read is taken out whole.
        match new {
            Some(n) => Change::New(add_res(self.m, res, "XObject", "OmniR", Obj::Ref(n))),
            None => Change::Drop,
        }
    }

    fn xobject(&mut self, nm: &[u8], res: &mut Dict, ctm: Mat, depth: u32) -> Change {
        let Some(Obj::Ref(id)) = res_entry(self.m, res, "XObject", nm) else { return Change::Keep };
        let Some(d) = self.m.dict(id).cloned() else { return Change::Keep };
        if d.is_type("Subtype", "Image") {
            return self.picture(id, res, ctm);
        }
        if !d.is_type("Subtype", "Form") || depth > 12 {
            return Change::Keep;
        }
        let Some(Obj::Stream(s)) = self.m.get(id) else { return Change::Keep };
        let Some(content) = crate::filters::decode(self.m, s) else { return Change::Keep };
        let mx = self.m.rarray(d.get("Matrix")).and_then(|a| mat(&a.iter().map(|o| self.m.resolve(o).clone()).collect::<Vec<_>>())).unwrap_or(ID);
        let inner = d.get("Resources").and_then(|o| self.m.rdict(o)).cloned().unwrap_or_else(|| res.clone());
        match self.run(&content, &inner, mul(mx, ctm), depth + 1) {
            None => Change::Keep,
            Some((c, r)) => {
                let mut nd = d;
                for k in ["Filter", "DecodeParms", "Length", "PieceInfo", "Metadata"] {
                    nd.remove(k);
                }
                nd.set("Resources", r);
                let new = self.m.add(flate_stream(nd, &c));
                Change::New(add_res(self.m, res, "XObject", "OmniR", Obj::Ref(new)))
            }
        }
    }
}

/// An inline picture (`BI … ID … EI`) as a picture stream.
pub(crate) fn inline_image(m: &Model, raw: &[u8], res: &Dict) -> Option<Stream> {
    let id = raw.windows(3).position(|w| w[0].is_ascii_whitespace() && &w[1..] == b"ID")?;
    let head = [b"<<".as_slice(), raw.get(2..id)?, b">> d"].concat();
    let Obj::Dict(d) = parse(&head).into_iter().next()?.args.into_iter().next()? else { return None };
    let long = |k: &[u8]| -> String {
        match k {
            b"BPC" => "BitsPerComponent".into(),
            b"CS" => "ColorSpace".into(),
            b"D" => "Decode".into(),
            b"DP" => "DecodeParms".into(),
            b"F" => "Filter".into(),
            b"H" => "Height".into(),
            b"IM" => "ImageMask".into(),
            b"I" => "Interpolate".into(),
            b"W" => "Width".into(),
            k => String::from_utf8_lossy(k).into_owned(),
        }
    };
    fn full(o: Obj) -> Obj {
        match o {
            Obj::Name(n) => name(match n.as_slice() {
                b"G" => "DeviceGray",
                b"RGB" => "DeviceRGB",
                b"CMYK" => "DeviceCMYK",
                b"I" => "Indexed",
                b"AHx" => "ASCIIHexDecode",
                b"A85" => "ASCII85Decode",
                b"LZW" => "LZWDecode",
                b"Fl" => "FlateDecode",
                b"RL" => "RunLengthDecode",
                b"CCF" => "CCITTFaxDecode",
                b"DCT" => "DCTDecode",
                _ => return Obj::Name(n),
            }),
            Obj::Array(a) => Obj::Array(a.into_iter().map(full).collect()),
            o => o,
        }
    }
    let mut out = Dict::new().with("Type", name("XObject")).with("Subtype", name("Image"));
    for (k, v) in d.0 {
        let k = long(&k);
        let mut v = if matches!(k.as_str(), "ColorSpace" | "Filter") { full(v) } else { v };
        if let ("ColorSpace", Obj::Name(nm)) = (k.as_str(), &v) {
            v = res_entry(m, res, "ColorSpace", nm).unwrap_or(v);
        }
        out.set(&k, v);
    }
    let mut data = raw.get(id + 4..raw.len().saturating_sub(2))?.to_vec();
    if data.last().is_some_and(|c| c.is_ascii_whitespace()) {
        data.pop();
    }
    Some(Stream { dict: out, data: Arc::new(data) })
}

/// Paints the parts of a picture that lie in the areas.
fn paint_over(p: &mut Pixels, ctm: Mat, zone: &Zone) {
    let Some(inv) = invert(ctm) else { return };
    let (w, h) = (p.w as f64, p.h as f64);
    let px = zone.fill.map(|v| (v * 255.0).round() as u8);
    if p.gray && !p.stencil && !(px[0] == px[1] && px[1] == px[2]) {
        p.data = p.data.iter().flat_map(|&v| [v, v, v]).collect();
        p.gray = false;
    }
    let straight = (ctm[1].abs() < 1e-9 && ctm[2].abs() < 1e-9) || (ctm[0].abs() < 1e-9 && ctm[3].abs() < 1e-9);
    for r in &zone.rects {
        // The area in the picture's own space: the box to look at, then each pixel that touches it.
        let b = bounds(&quad(inv, *r));
        let col = |v: f64| (v * w).clamp(0.0, w);
        let row = |v: f64| ((1.0 - v) * h).clamp(0.0, h);
        for y in row(b[3]).floor() as usize..row(b[1]).ceil() as usize {
            for x in col(b[0]).floor() as usize..col(b[2]).ceil() as usize {
                if !straight {
                    let c = [x as f64 / w, 1.0 - (y as f64 + 1.0) / h, (x as f64 + 1.0) / w, 1.0 - y as f64 / h];
                    if !overlap(&quad(ctm, c), &rect_quad(r)) {
                        continue;
                    }
                }
                let i = y * p.w + x;
                let a = p.alpha.as_mut().and_then(|a| a.get_mut(i));
                if p.stencil {
                    if let Some(a) = a {
                        *a = 0;
                    }
                    continue;
                }
                if let Some(a) = a {
                    *a = 255;
                }
                if p.gray {
                    p.data[i] = px[0];
                } else {
                    p.data[i * 3..i * 3 + 3].copy_from_slice(&px);
                }
            }
        }
    }
}

/// Annotations and fields that touch the areas go.
fn drop_annots(m: &mut Model, page: u32, rects: &[[f64; 4]]) -> usize {
    let list: Vec<u32> = annot_list(m, page);
    let mut gone = HashSet::new();
    for &a in &list {
        let Some(d) = m.dict(a) else { continue };
        if d.is_type("Subtype", "Redact") {
            continue;
        }
        let Some(r) = m.rect(d.get("Rect")) else { continue };
        let r = [r[0] + 0.5, r[1] + 0.5, r[2] - 0.5, r[3] - 0.5];
        if r[0] < r[2] && r[1] < r[3] && rects.iter().any(|z| overlap(&rect_quad(z), &rect_quad(&r))) {
            gone.insert(a);
            gone.extend(d.get("Popup").and_then(|o| o.as_ref_id()));
        }
    }
    // Replies to a note that goes.
    for _ in 0..4 {
        for &a in &list {
            if m.dict(a).and_then(|d| d.get("IRT")).and_then(|o| o.as_ref_id()).is_some_and(|p| gone.contains(&p)) {
                gone.insert(a);
            }
        }
    }
    if gone.is_empty() {
        return 0;
    }
    for f in crate::forms::fields(m) {
        if f.widgets.iter().any(|w| gone.contains(w)) {
            let _ = crate::forms::remove_field(m, &serde_json::json!({ "name": f.name }));
        }
    }
    keep_annots(m, page, |r| !gone.contains(&r));
    gone.len()
}

fn annot_list(m: &Model, page: u32) -> Vec<u32> {
    m.dict(page).and_then(|d| m.rarray(d.get("Annots"))).map(|a| a.iter().filter_map(|o| o.as_ref_id()).collect()).unwrap_or_default()
}

fn keep_annots(m: &mut Model, page: u32, keep: impl Fn(u32) -> bool) {
    let list: Vec<Obj> = annot_list(m, page).into_iter().filter(|&r| keep(r)).map(Obj::Ref).collect();
    if let Some(d) = m.dict_mut(page) {
        d.set("Annots", Obj::Array(list));
    }
}

/// Alternative texts in the document's structure that belong to this page.
fn drop_struct_text(m: &mut Model, page: u32) {
    let ids: Vec<u32> = m.objs.iter().filter(|(_, o)| o.as_dict().is_some_and(|d| d.contains("S") && d.get("Pg").and_then(|p| p.as_ref_id()) == Some(page))).map(|(k, _)| *k).collect();
    for id in ids {
        if let Some(d) = m.dict_mut(id) {
            for k in ["ActualText", "Alt", "E", "T"] {
                d.remove(k);
            }
        }
    }
}

/// Whether letters are still drawn inside the areas after the cleaning.
fn left_over(m: &Model, pi: usize, rects: &[[f64; 4]]) -> Option<bool> {
    let mut c = m.clone();
    crate::edit::keep(&mut c, &[pi]).ok()?;
    let pdf = hayro::hayro_syntax::Pdf::new(c.write()).ok()?;
    let view = View::of(m, *m.pages.get(pi)?);
    let zones: Vec<[f64; 4]> = rects.iter().map(|r| view.rect_to_view(*r)).collect();
    let glyphs = crate::text::page_glyphs(pdf.pages().first()?);
    Some(glyphs.iter().any(|g| {
        // The middle of the letter's body.
        let (nx, ny) = (g.dy, -g.dx);
        let (x, y) = if g.vertical {
            (g.ox + g.size / 2.0, g.oy - g.size / 2.0)
        } else {
            (g.ox + g.dx * g.adv / 2.0 + nx * g.size * 0.3, g.oy + g.dy * g.adv / 2.0 + ny * g.size * 0.3)
        };
        !g.text.trim().is_empty() && zones.iter().any(|z| x > z[0] && x < z[0] + z[2] && y > z[1] && y < z[1] + z[3])
    }))
}

/// The page as a picture of itself (the last resort for drawings this module cannot take apart).
fn flatten_to_picture(m: &mut Model, pi: usize, zone: &Zone) -> Result<(), String> {
    let page = m.pages[pi];
    let view = View::of(m, page);
    let mut c = m.clone();
    crate::edit::keep(&mut c, &[pi])?;
    let pdf = hayro::hayro_syntax::Pdf::new(c.write()).map_err(|_| "redact: the page cannot be read")?;
    let pix = crate::api::render_pixmap(&pdf, 0, 200.0 / 72.0, false)?;
    let (w, h) = (pix.width() as usize, pix.height() as usize);
    let mut p = Pixels { w, h, data: pix.data_as_u8_slice().chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect(), gray: false, alpha: None, stencil: false };
    let (vw, vh) = view.size();
    let up = view.up_matrix();
    paint_over(&mut p, mul([vw, 0.0, 0.0, vh, 0.0, 0.0], up), zone);
    let s = pixels::encode(m, &p);
    let im = m.add(s);
    let content = format!("q {} {} 0 0 {} 0 0 cm /Im0 Do Q\n", cm(up), n(vw), n(vh));
    if let Some(d) = m.dict_mut(page) {
        d.set("Resources", Dict::new().with("XObject", Dict::new().with("Im0", Obj::Ref(im))));
    }
    set_page_content(m, page, content.as_bytes());
    Ok(())
}

/// Takes everything in the zone out of the page. Returns how many things went.
fn clean_page(m: &mut Model, pi: usize, zone: &Zone) -> Result<usize, String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let mut removed = 0;
    let mut whole = false;
    match page_content(m, page) {
        Ok(content) => {
            let res = m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
            let mut c = Cleaner { m, zone: zone.clone(), removed: 0, seen: HashMap::new() };
            let done = c.run(&content, &res, ID, 0);
            removed = c.removed;
            if let Some((data, res)) = done {
                set_page_content(m, page, &data);
                if let Some(d) = m.dict_mut(page) {
                    d.set("Resources", res);
                }
            }
        }
        Err(e) if zone.text_only => return Err(e),
        Err(_) => whole = true,
    }
    if zone.text_only {
        return Ok(removed);
    }
    if !zone.rects.is_empty() {
        if whole || left_over(m, pi, &zone.rects).unwrap_or(true) {
            flatten_to_picture(m, pi, zone)?;
            removed += 1;
        }
        removed += drop_annots(m, page, &zone.rects);
    }
    if removed > 0 {
        drop_struct_text(m, page);
        if let Some(d) = m.dict_mut(page) {
            for k in ["Thumb", "PieceInfo", "Metadata"] {
                d.remove(k);
            }
        }
    }
    Ok(removed)
}

/// Takes only the letters in `rects` (view space) out of a page, for text that is set anew.
pub(crate) fn erase_text(m: &mut Model, pi: usize, rects: &[[f64; 4]]) -> Result<usize, String> {
    let view = View::of(m, *m.pages.get(pi).ok_or("page out of range")?);
    let zone = Zone { rects: rects.iter().map(|r| view.rect_to_user(*r)).collect(), hidden: false, text_only: true, fill: [1.0; 3] };
    clean_page(m, pi, &zone)
}

/// How a marked area looks afterwards.
struct Look {
    fill: Option<[f64; 3]>,
    label: String,
    label_color: [f64; 3],
    repeat: bool,
}

impl Look {
    fn of(v: &Value) -> Look {
        let color = |k: &str| v.get(k).and_then(|c| c.as_str()).and_then(parse_color);
        Look {
            fill: match v.get("fill").and_then(|c| c.as_str()) {
                Some("none") => None,
                _ => Some(color("fill").unwrap_or([0.0; 3])),
            },
            label: v.get("label").and_then(|c| c.as_str()).unwrap_or("").trim().to_string(),
            label_color: color("labelColor").unwrap_or([1.0; 3]),
            repeat: v.get("repeat").and_then(|c| c.as_bool()).unwrap_or(false),
        }
    }
}

fn draw_boxes(m: &mut Model, pi: usize, rects: &[([f64; 4], Look)]) {
    let page = m.pages[pi];
    let view = View::of(m, page);
    let (_, vh) = view.size();
    let mut c = format!("q {}\n", cm(view.up_matrix()));
    let mut fw = crate::fonts::Writer::new(false);
    for (r, look) in rects {
        let (x, y, w, h) = (r[0], vh - r[1] - r[3], r[2], r[3]);
        if let Some(f) = look.fill {
            c += &format!("{} {} {} {} {} re f\n", rgb_op(f, false), n(x), n(y), n(w), n(h));
        }
        if look.label.is_empty() {
            continue;
        }
        let s = fw.shape(m, &look.label);
        let size = (h * 0.7).min((w - 2.0).max(1.0) * 1000.0 / s.w.max(1.0)).clamp(1.0, if look.repeat { 9.0 } else { 36.0 });
        let f = crate::fonts::page_font(m, page, s.font);
        let (tw, step) = (s.width(size), size * 1.3);
        c += &format!("q {} {} {} {} re W n BT {} /{f} {} Tf\n", n(x), n(y), n(w), n(h), rgb_op(look.label_color, false), n(size));
        if look.repeat {
            let mut ty = y + h - size;
            while ty > y - size {
                let mut tx = x + 2.0;
                while tx < x + w {
                    c += &format!("1 0 0 1 {} {} Tm {}\n", n(tx), n(ty), s.paint(size));
                    tx += tw + size;
                }
                ty -= step;
            }
        } else {
            c += &format!("1 0 0 1 {} {} Tm {}\n", n(x + (w - tw) / 2.0), n(y + (h - size * 0.7) / 2.0), s.paint(size));
        }
        c += "ET Q\n";
    }
    c += "Q\n";
    overlay(m, page, &c);
}

/// `redact { page, rects, fill?: "#000000"|"none", label?, labelColor?, repeat? }`.
pub fn redact(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let rects: Vec<[f64; 4]> = v
        .get("rects")
        .and_then(|r| r.as_array())
        .into_iter()
        .flatten()
        .filter_map(|r| r.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect::<Vec<f64>>()))
        .filter(|a| a.len() == 4)
        .map(|a| [a[0].min(a[0] + a[2]), a[1].min(a[1] + a[3]), a[2].abs(), a[3].abs()])
        .collect();
    if rects.is_empty() {
        return Err("redact.rects missing".into());
    }
    let zone = Zone { rects: rects.iter().map(|r| view.rect_to_user(*r)).collect(), hidden: false, text_only: false, fill: Look::of(v).fill.unwrap_or([1.0; 3]) };
    clean_page(m, pi, &zone)?;
    draw_boxes(m, pi, &rects.into_iter().map(|r| (r, Look::of(v))).collect::<Vec<_>>());
    Ok(())
}

/// `applyRedactions { pages? }`: everything under the redaction marks goes, and the marks with it.
pub fn apply_marks(m: &mut Model, v: &Value) -> Result<(), String> {
    let mut any = false;
    for pi in crate::edit::pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let marks: Vec<u32> = annot_list(m, page).into_iter().filter(|&a| m.dict(a).is_some_and(|d| d.is_type("Subtype", "Redact"))).collect();
        if marks.is_empty() {
            continue;
        }
        any = true;
        let mut boxes: Vec<([f64; 4], Look)> = Vec::new();
        for &a in &marks {
            let Some(d) = m.dict(a) else { continue };
            let nums_of = |k: &str| -> Vec<f64> { m.rarray(d.get(k)).map(|a| a.iter().filter_map(|x| m.resolve(x).as_f64()).collect()).unwrap_or_default() };
            let mut rects: Vec<[f64; 4]> = nums_of("QuadPoints").chunks_exact(8).map(|c| bounds(&[(c[0], c[1]), (c[2], c[3]), (c[4], c[5]), (c[6], c[7])])).collect();
            if rects.is_empty() {
                rects.extend(m.rect(d.get("Rect")));
            }
            let ic = nums_of("IC");
            let fill = match ic.len() {
                1 => Some([ic[0]; 3]),
                3 => Some([ic[0], ic[1], ic[2]]),
                4 => Some([0, 1, 2].map(|i| (1.0 - ic[i]) * (1.0 - ic[3]))),
                // A mark of another program without a colour: the area stays empty.
                _ => None,
            };
            let str_of = |k: &str| d.get(k).and_then(|o| m.resolve(o).as_str_bytes());
            let label = str_of("OverlayText").map(crate::obj::decode_text).unwrap_or_default();
            let (_, label_color) = crate::forms::parse_da(&String::from_utf8_lossy(str_of("DA").unwrap_or_default()));
            let repeat = matches!(d.get("Repeat").map(|o| m.resolve(o)), Some(Obj::Bool(true)));
            for r in rects {
                boxes.push((view.rect_to_view(r), Look { fill, label: label.clone(), label_color, repeat }));
            }
        }
        let zone = Zone { rects: boxes.iter().map(|(r, _)| view.rect_to_user(*r)).collect(), hidden: false, text_only: false, fill: boxes.iter().find_map(|b| b.1.fill).unwrap_or([1.0; 3]) };
        keep_annots(m, page, |r| !marks.contains(&r));
        clean_page(m, pi, &zone)?;
        draw_boxes(m, pi, &boxes);
    }
    if any { Ok(()) } else { Err("no redaction marks".into()) }
}

/// Takes the text drawn invisibly (a recognition layer, hidden words) out of every page.
pub fn hidden_text(m: &mut Model) -> Result<usize, String> {
    let zone = Zone { rects: Vec::new(), hidden: true, text_only: false, fill: [0.0; 3] };
    let mut total = 0;
    for pi in 0..m.pages.len() {
        total += clean_page(m, pi, &zone)?;
    }
    Ok(total)
}
