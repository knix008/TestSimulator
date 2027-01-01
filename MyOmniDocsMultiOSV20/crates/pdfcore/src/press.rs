//! Print production: the boxes of a page (trim, bleed, art), printer's marks around the finished size, lines
//! too thin to print, colours turned into grey or into inks, the plates (separations) of a page with what
//! overprints, and the places where something is see-through.

use crate::content::{n, standard_width, winansi};
use crate::cstream::{self, Inst};
use crate::edit::{add_resource, f64_arg, overlay, pages_arg};
use crate::geom::View;
use crate::obj::{flate_stream, name, nums, Dict, Model, Obj, Stream};
use crate::text::r2;
use base64::Engine as _;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

// ───────────────────────── boxes

const BOXES: [(&str, &str); 5] = [("media", "MediaBox"), ("crop", "CropBox"), ("trim", "TrimBox"), ("bleed", "BleedBox"), ("art", "ArtBox")];

/// `pdf.boxes { id, page }`: the page's boxes in view space (the crop box is the view; the media box may reach
/// past it), and which of them the file names itself.
pub fn boxes(m: &Model, pi: usize) -> Result<Value, String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let d = m.dict(page).ok_or("no page")?;
    let mut v = json!({ "own": [] });
    let media = m.rect(d.get("MediaBox")).unwrap_or(view.bx);
    for (k, key) in BOXES {
        let own = m.rect(d.get(key));
        if own.is_some() {
            v["own"].as_array_mut().expect("list").push(json!(k));
        }
        // Missing boxes are the crop box (and that one the media box).
        let r = own.unwrap_or(if key == "MediaBox" { media } else { view.bx });
        v[k] = json!(view.rect_to_view(r).map(r2));
    }
    Ok(v)
}

fn rect_arg(v: &Value) -> Option<[f64; 4]> {
    let a = v.as_array()?;
    let r: Vec<f64> = a.iter().filter_map(|x| x.as_f64()).collect();
    (r.len() == 4 && r[2] > 0.0 && r[3] > 0.0).then(|| [r[0], r[1], r[2], r[3]])
}

/// `setBoxes { pages?, trim?, bleed?, art?, crop? }`: boxes in view space (`null` takes the box away). A box
/// never reaches past the media box; the bleed box holds the trim box.
pub fn set_boxes(m: &mut Model, v: &Value) -> Result<(), String> {
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let media = m.dict(page).and_then(|d| m.rect(d.get("MediaBox"))).unwrap_or(view.bx);
        let mut set: Vec<(&str, Option<[f64; 4]>)> = Vec::new();
        for (k, key) in BOXES.iter().skip(1) {
            match v.get(*k) {
                Some(Value::Null) => set.push((key, None)),
                Some(r) => {
                    let r = rect_arg(r).ok_or_else(|| format!("setBoxes.{k} must be [x, y, w, h]"))?;
                    let u = view.rect_to_user(r);
                    let u = [u[0].max(media[0]), u[1].max(media[1]), u[2].min(media[2]), u[3].min(media[3])];
                    if u[2] - u[0] < 1.0 || u[3] - u[1] < 1.0 {
                        return Err(format!("the {k} box is outside the page"));
                    }
                    set.push((key, Some(u)));
                }
                None => {}
            }
        }
        let d = m.dict_mut(page).ok_or("no page")?;
        for (key, r) in set {
            match r {
                Some(r) => d.set(key, nums(&r)),
                None => {
                    d.remove(key);
                }
            }
        }
        // The bleed holds the finished size.
        if let (Some(Obj::Array(t)), Some(Obj::Array(b))) = (d.get("TrimBox").cloned(), d.get("BleedBox").cloned()) {
            let f = |a: &Vec<Obj>| a.iter().filter_map(|x| x.as_f64()).collect::<Vec<f64>>();
            let (t, b) = (f(&t), f(&b));
            if t.len() == 4 && b.len() == 4 {
                d.set("BleedBox", nums(&[b[0].min(t[0]), b[1].min(t[1]), b[2].max(t[2]), b[3].max(t[3])]));
            }
        }
    }
    Ok(())
}

// ───────────────────────── printer's marks

/// The colour every plate prints (registration).
fn all_inks(m: &mut Model) -> Obj {
    let f = Dict::new().with("FunctionType", 2).with("Domain", nums(&[0.0, 1.0])).with("C0", nums(&[0.0; 4])).with("C1", nums(&[1.0; 4])).with("N", 1);
    Obj::Array(vec![name("Separation"), name("All"), name("DeviceCMYK"), Obj::Ref(m.add(f))])
}

/// `printerMarks { pages?, crop?, bleed?, registration?, colorBars?, pageInfo?, bleedSize?: 9, offset?, length?: 18, label?, date? }`:
/// the sheet grows around the finished size (the trim box, else the crop box) and gets the marks a printing
/// house cuts and checks by: crop and bleed marks, registration targets, colour bars and a line about the page.
pub fn printer_marks(m: &mut Model, v: &Value) -> Result<(), String> {
    let on = |k: &str| v.get(k).and_then(|x| x.as_bool()).unwrap_or(true);
    let bleed = f64_arg(v, "bleedSize", 9.0).clamp(0.0, 72.0);
    let offset = f64_arg(v, "offset", bleed + 3.0).clamp(0.0, 72.0);
    let length = f64_arg(v, "length", 18.0).clamp(4.0, 72.0);
    let label = v.get("label").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let date = v.get("date").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let room = offset + length + if on("colorBars") || on("pageInfo") { 16.0 } else { 4.0 };
    let pages = pages_arg(m, v, "pages")?;
    let total = m.pages.len();
    let mut fonts = crate::fonts::Writer::new(false);
    for pi in pages {
        let page = m.pages[pi];
        let view = View::of(m, page);
        let d = m.dict(page).ok_or("no page")?;
        let media = m.rect(d.get("MediaBox")).unwrap_or(view.bx);
        let trim = m.rect(d.get("TrimBox")).unwrap_or(view.bx);
        let grow = |r: [f64; 4], k: f64| [r[0] - k, r[1] - k, r[2] + k, r[3] + k];
        let sheet = grow(trim, room);
        let sheet = [sheet[0].min(media[0]), sheet[1].min(media[1]), sheet[2].max(media[2]), sheet[3].max(media[3])];
        let b = grow(trim, bleed);
        let bleed_box = [b[0].max(media[0]), b[1].max(media[1]), b[2].min(media[2]), b[3].min(media[3])];
        let reg = all_inks(m);
        let cs = add_resource(m, page, "ColorSpace", "OmniReg", reg);
        let mut c = format!("q /{cs} CS /{cs} cs 1 SC 1 sc 0.3 w\n");
        let [x0, y0, x1, y1] = trim;
        let corner = |c: &mut String, x: f64, y: f64, dx: f64, dy: f64, from: f64, len: f64| {
            // Two lines out from the corner, along its edges, starting `from` away.
            *c += &format!("{} {} m {} {} l S\n", n(x + dx * from), n(y), n(x + dx * (from + len)), n(y));
            *c += &format!("{} {} m {} {} l S\n", n(x), n(y + dy * from), n(x), n(y + dy * (from + len)));
        };
        if on("crop") {
            for (x, y, dx, dy) in [(x0, y0, -1.0, -1.0), (x1, y0, 1.0, -1.0), (x0, y1, -1.0, 1.0), (x1, y1, 1.0, 1.0)] {
                corner(&mut c, x, y, dx, dy, offset, length);
            }
        }
        if on("bleed") && bleed > 0.0 {
            let [a0, b0, a1, b1] = grow(trim, bleed);
            for (x, y, dx, dy) in [(a0, b0, -1.0, -1.0), (a1, b0, 1.0, -1.0), (a0, b1, -1.0, 1.0), (a1, b1, 1.0, 1.0)] {
                corner(&mut c, x, y, dx, dy, offset - bleed + 2.0, length / 2.0);
            }
        }
        if on("registration") {
            let r = (length / 3.0).min(7.0);
            let at = offset + length / 2.0;
            let mid = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
            for (x, y) in [(mid.0, y1 + at), (mid.0, y0 - at), (x0 - at, mid.1), (x1 + at, mid.1)] {
                c += &format!("{} {} m {} {} l {} {} m {} {} l S\n", n(x - r * 1.5), n(y), n(x + r * 1.5), n(y), n(x), n(y - r * 1.5), n(x), n(y + r * 1.5));
                c += &circle(x, y, r);
                c += "S\n";
                c += &circle(x, y, r / 2.0);
                c += "f\n";
            }
        }
        c += "Q\n";
        if on("colorBars") {
            // Process inks, their mixtures, and black in steps.
            let patches: [[f64; 4]; 18] = [
                [1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0],
                [1.0, 1.0, 0.0, 0.0], [1.0, 0.0, 1.0, 0.0], [0.0, 1.0, 1.0, 0.0], [1.0, 1.0, 1.0, 0.0],
                [0.0, 0.0, 0.0, 0.1], [0.0, 0.0, 0.0, 0.2], [0.0, 0.0, 0.0, 0.3], [0.0, 0.0, 0.0, 0.4], [0.0, 0.0, 0.0, 0.5],
                [0.0, 0.0, 0.0, 0.6], [0.0, 0.0, 0.0, 0.7], [0.0, 0.0, 0.0, 0.8], [0.0, 0.0, 0.0, 0.9], [0.5, 0.5, 0.5, 0.0],
            ];
            let size = 9.0_f64.min((x1 - x0) / 20.0);
            let y = y1 + offset + length + 2.0;
            c += "q\n";
            for (i, p) in patches.iter().enumerate() {
                c += &format!("{} {} {} {} k {} {} {} {} re f\n", n(p[0]), n(p[1]), n(p[2]), n(p[3]), n(x0 + i as f64 * size), n(y), n(size), n(size));
            }
            c += "Q\n";
        }
        if on("pageInfo") {
            let info = [label.as_str(), &format!("{} / {}", pi + 1, total), date.as_str()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join("   ");
            let shaped = fonts.shape(m, &info);
            let f = crate::fonts::page_font(m, page, shaped.font);
            c += &format!("q /{cs} cs 1 sc BT /{f} 6 Tf {} {} Td {} ET Q\n", n(x0), n(y0 - offset - length - 8.0), shaped.paint(6.0));
        }
        overlay(m, page, &format!("/Artifact <</Type /Layout /OmniMarks true>> BDC\n{c}EMC\n"));
        let d = m.dict_mut(page).ok_or("no page")?;
        d.set("MediaBox", nums(&sheet));
        d.set("CropBox", nums(&sheet));
        d.set("TrimBox", nums(&trim));
        if bleed > 0.0 {
            d.set("BleedBox", nums(&bleed_box));
        }
    }
    Ok(())
}

fn circle(x: f64, y: f64, r: f64) -> String {
    let k = r * 0.5523;
    format!(
        "{} {} m {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c {} {} {} {} {} {} c h ",
        n(x + r), n(y),
        n(x + r), n(y + k), n(x + k), n(y + r), n(x), n(y + r),
        n(x - k), n(y + r), n(x - r), n(y + k), n(x - r), n(y),
        n(x - r), n(y - k), n(x - k), n(y - r), n(x), n(y - r),
        n(x + k), n(y - r), n(x + r), n(y - k), n(x + r), n(y)
    )
}

// ───────────────────────── what a page's drawing uses

/// The resources of a page.
fn page_res(m: &Model, page: u32) -> Dict {
    m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o)).cloned().unwrap_or_default()
}

fn res_entry(m: &Model, res: &Dict, cat: &str, key: &[u8]) -> Option<Obj> {
    let sub = res.get(cat).and_then(|o| m.rdict(o))?;
    sub.0.iter().find(|x| x.0 == key).map(|x| x.1.clone())
}

/// The forms, patterns and Type 3 glyphs a resource dictionary draws with (followed into the forms).
fn drawings(m: &Model, res: &Dict, out: &mut Vec<(u32, Dict)>, seen: &mut HashSet<u32>, depth: u32) {
    if depth > 12 {
        return;
    }
    let refs = |cat: &str| -> Vec<u32> { res.get(cat).and_then(|o| m.rdict(o)).map(|d| d.0.iter().filter_map(|x| x.1.as_ref_id()).collect()).unwrap_or_default() };
    for id in refs("XObject").into_iter().chain(refs("Pattern")) {
        let Some(Obj::Stream(s)) = m.get(id) else { continue };
        let form = s.dict.is_type("Subtype", "Form") || m.rnum(s.dict.get("PatternType")) == Some(1.0);
        if !form || !seen.insert(id) {
            continue;
        }
        let own = s.dict.get("Resources").and_then(|o| m.rdict(o)).cloned().unwrap_or_else(|| res.clone());
        out.push((id, own.clone()));
        drawings(m, &own, out, seen, depth + 1);
    }
    for f in res.get("Font").and_then(|o| m.rdict(o)).map(|d| d.0.iter().map(|x| x.1.clone()).collect::<Vec<_>>()).unwrap_or_default() {
        let Some(fd) = m.rdict(&f).filter(|d| d.is_type("Subtype", "Type3")) else { continue };
        let own = fd.get("Resources").and_then(|o| m.rdict(o)).cloned().unwrap_or_else(|| res.clone());
        for (_, g) in fd.get("CharProcs").and_then(|o| m.rdict(o)).map(|d| d.0.clone()).unwrap_or_default() {
            if let Some(id) = g.as_ref_id().filter(|id| seen.insert(*id)) {
                out.push((id, own.clone()));
            }
        }
    }
}

/// The decoded data of a stream object.
fn stream_data(m: &Model, id: u32) -> Option<Vec<u8>> {
    let Some(Obj::Stream(s)) = m.get(id) else { return None };
    crate::filters::decode(m, s)
}

/// A stream object with new data (compressed), its dictionary otherwise kept.
fn set_stream(m: &mut Model, id: u32, data: &[u8]) {
    let Some(Obj::Stream(s)) = m.get(id) else { return };
    let mut d = s.dict.clone();
    for k in ["Filter", "DecodeParms", "Length"] {
        d.remove(k);
    }
    m.objs.insert(id, Obj::Stream(flate_stream(d, data)));
}

/// The scale a matrix gives lengths (the square root of its area).
fn scale_of(a: &[f64]) -> f64 {
    if a.len() < 4 {
        return 1.0;
    }
    (a[0] * a[3] - a[1] * a[2]).abs().sqrt()
}

fn nums_of(args: &[Obj]) -> Vec<f64> {
    args.iter().filter_map(|a| a.as_f64()).collect()
}

// ───────────────────────── hairlines

/// `fixHairlines { pages?, below?: 0.25, width?: 0.5 }`: lines thinner than `below` points on the paper become
/// `width` points (the thinnest line, `0 w`, too). The reply's notes say how many were changed.
pub fn fix_hairlines(m: &mut Model, v: &Value) -> Result<(), String> {
    let below = f64_arg(v, "below", 0.25).max(0.0);
    let width = f64_arg(v, "width", 0.5).max(below).max(0.01);
    let mut fixed = 0usize;
    let mut done: HashSet<u32> = HashSet::new();
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let res = page_res(m, page);
        let data = cstream::page_content(m, page)?;
        let (out, n) = thicker(m, &data, &res, 1.0, below, width, &mut done, &mut fixed);
        if n > 0 {
            cstream::set_page_content(m, page, &out);
        }
    }
    m.notes.push(json!({ "op": "fixHairlines", "fixed": fixed }));
    Ok(())
}

/// The drawing with its thin lines made thicker; forms it draws are changed in place (each once).
#[allow(clippy::too_many_arguments)]
fn thicker(m: &mut Model, data: &[u8], res: &Dict, base: f64, below: f64, width: f64, done: &mut HashSet<u32>, fixed: &mut usize) -> (Vec<u8>, usize) {
    let mut insts = cstream::parse(data);
    let mut stack = vec![base];
    let mut here = 0;
    for i in insts.iter_mut() {
        let top = stack.len() - 1;
        match i.op.as_str() {
            "q" => stack.push(stack[top]),
            "Q" if top > 0 => {
                stack.pop();
            }
            "cm" => stack[top] *= scale_of(&nums_of(&i.args)),
            "w" => {
                let w = nums_of(&i.args).first().copied().unwrap_or(1.0);
                let s = stack[top].max(1e-9);
                if w * s < below {
                    i.args = vec![Obj::Real(width / s)];
                    here += 1;
                }
            }
            "Do" => {
                let Some(Obj::Name(nm)) = i.args.first() else { continue };
                let Some(id) = res_entry(m, res, "XObject", nm).and_then(|o| o.as_ref_id()) else { continue };
                let Some(Obj::Stream(s)) = m.get(id) else { continue };
                if !s.dict.is_type("Subtype", "Form") || !done.insert(id) {
                    continue;
                }
                let k = stack[top] * s.dict.get("Matrix").and_then(|o| m.resolve(o).as_array()).map_or(1.0, |a| scale_of(&a.iter().filter_map(|x| x.as_f64()).collect::<Vec<_>>()));
                let own = s.dict.get("Resources").and_then(|o| m.rdict(o)).cloned().unwrap_or_else(|| res.clone());
                if let Some(d) = stream_data(m, id) {
                    let (out, c) = thicker(m, &d, &own, k, below, width, done, fixed);
                    if c > 0 {
                        set_stream(m, id, &out);
                    }
                }
            }
            _ => {}
        }
    }
    *fixed += here;
    (cstream::serialize(&insts), here)
}

// ───────────────────────── colours

/// What a colour space is, for changing colours by hand.
#[derive(Clone, Debug)]
enum Kind {
    Gray,
    Rgb,
    Cmyk,
    /// Named inks: the names, and the space itself (its tint transform says how they look).
    Spot(Vec<String>, Obj),
    /// Patterns, indexed colours, Lab …: left as they are.
    Other,
}

fn kind_of(m: &Model, o: &Obj) -> Kind {
    let o = m.resolve(o);
    match o {
        Obj::Name(nm) => match nm.as_slice() {
            b"DeviceGray" | b"G" | b"CalGray" => Kind::Gray,
            b"DeviceRGB" | b"RGB" | b"CalRGB" => Kind::Rgb,
            b"DeviceCMYK" | b"CMYK" => Kind::Cmyk,
            _ => Kind::Other,
        },
        Obj::Array(a) => match a.first().map(|x| m.resolve(x)) {
            Some(Obj::Name(k)) => match k.as_slice() {
                b"ICCBased" => match a.get(1).and_then(|s| m.rdict(s)).and_then(|d| m.rnum(d.get("N"))).unwrap_or(3.0) as i32 {
                    1 => Kind::Gray,
                    4 => Kind::Cmyk,
                    _ => Kind::Rgb,
                },
                b"CalGray" => Kind::Gray,
                b"CalRGB" => Kind::Rgb,
                b"Separation" => Kind::Spot(vec![ink_name(m, a.get(1))], o.clone()),
                b"DeviceN" => Kind::Spot(m.rarray(a.get(1)).map(|l| l.iter().map(|x| ink_name(m, Some(x))).collect()).unwrap_or_default(), o.clone()),
                _ => Kind::Other,
            },
            _ => Kind::Other,
        },
        _ => Kind::Other,
    }
}

fn ink_name(m: &Model, o: Option<&Obj>) -> String {
    match o.map(|o| m.resolve(o)) {
        Some(Obj::Name(nm)) => String::from_utf8_lossy(nm).into_owned(),
        _ => String::new(),
    }
}

fn named_kind(m: &Model, res: &Dict, nm: &[u8]) -> Kind {
    match nm {
        b"DeviceGray" | b"DeviceRGB" | b"DeviceCMYK" => kind_of(m, &Obj::Name(nm.to_vec())),
        _ => res_entry(m, res, "ColorSpace", nm).map_or(Kind::Other, |o| kind_of(m, &o)),
    }
}

/// How dark a colour of inks is, as a grey (1 = white).
fn gray_of_inks(c: &[f64]) -> f64 {
    let g = |i: usize| c.get(i).copied().unwrap_or(0.0);
    1.0 - (0.3 * g(0) + 0.59 * g(1) + 0.11 * g(2) + g(3)).min(1.0)
}

fn gray_of_rgb(c: &[f64]) -> f64 {
    let g = |i: usize| c.get(i).copied().unwrap_or(0.0);
    (0.3 * g(0) + 0.59 * g(1) + 0.11 * g(2)).clamp(0.0, 1.0)
}

/// The tint transform of a named-ink space, evaluated: tints → process inks (or another space's values).
struct Spots<'a> {
    m: &'a Model,
    cache: HashMap<(String, Vec<u64>), f64>,
}

impl Spots<'_> {
    /// The grey a colour of named inks looks like.
    fn gray(&mut self, space: &Obj, tints: &[f64]) -> f64 {
        let key = (format!("{space:?}"), tints.iter().map(|t| t.to_bits()).collect());
        if let Some(g) = self.cache.get(&key) {
            return *g;
        }
        let m = self.m;
        let a = m.resolve(space).as_array().cloned().unwrap_or_default();
        let g = match (a.get(2), a.get(3)) {
            (Some(alt), Some(f)) => match crate::pdfx::function_values(m, f, &[tints.to_vec()]).and_then(|v| v.into_iter().next()) {
                Some(out) => match kind_of(m, alt) {
                    Kind::Cmyk => gray_of_inks(&out),
                    Kind::Rgb => gray_of_rgb(&out),
                    Kind::Gray => out.first().copied().unwrap_or(1.0),
                    _ => 1.0 - tints.iter().copied().fold(0.0, f64::max),
                },
                None => 1.0 - tints.iter().copied().fold(0.0, f64::max),
            },
            _ => 1.0 - tints.iter().copied().fold(0.0, f64::max),
        };
        self.cache.insert(key, g);
        g
    }
}

/// `convertColors { pages?, to: "gray" | "cmyk", dpi?: 300 }`: every colour of the pages in process inks (what
/// is see-through merged into pictures first, as a print file without transparency has it), or in greys.
pub fn convert_colors(m: &mut Model, v: &Value) -> Result<(), String> {
    let to = v.get("to").and_then(|x| x.as_str()).unwrap_or("gray");
    let pages = pages_arg(m, v, "pages")?;
    let dpi = f64_arg(v, "dpi", 300.0).clamp(72.0, 600.0);
    crate::pdfx::to_inks(m, &pages, dpi, false)?;
    if to == "cmyk" {
        return Ok(());
    }
    if to != "gray" {
        return Err(format!("convertColors.to: {to} is not gray or cmyk"));
    }
    // Everything the pages draw with, once.
    let mut list: Vec<(u32, Dict)> = Vec::new();
    let mut seen = HashSet::new();
    let mut reach: HashSet<u32> = HashSet::new();
    for &pi in &pages {
        let page = m.pages[pi];
        let res = page_res(m, page);
        drawings(m, &res, &mut list, &mut seen, 0);
        let mut queue = Vec::new();
        crate::obj::collect_refs(&Obj::Dict(res.clone()), &mut queue);
        if let Some(c) = m.dict(page).and_then(|d| d.get("Contents")) {
            crate::obj::collect_refs(c, &mut queue);
        }
        while let Some(id) = queue.pop() {
            if reach.insert(id) {
                if let Some(o) = m.get(id) {
                    crate::obj::collect_refs(o, &mut queue);
                }
            }
        }
    }
    // The drawing: colour instructions in greys.
    let mut spots = Spots { m, cache: HashMap::new() };
    let mut pages_out = Vec::new();
    for &pi in &pages {
        let page = m.pages[pi];
        let res = page_res(m, page);
        let data = cstream::page_content(m, page)?;
        pages_out.push((page, grayed(&mut spots, &data, &res)));
    }
    let mut forms_out = Vec::new();
    for (id, res) in &list {
        if let Some(d) = stream_data(m, *id) {
            forms_out.push((*id, grayed(&mut spots, &d, res)));
        }
    }
    // Pictures and blends.
    let mut pictures = Vec::new();
    let mut blends = Vec::new();
    let mut masks: HashSet<u32> = HashSet::new();
    for id in &reach {
        if let Some(Obj::Stream(s)) = m.get(*id) {
            if let Some(mk) = s.dict.get("SMask").and_then(|o| o.as_ref_id()) {
                masks.insert(mk);
            }
        }
    }
    for id in reach.iter().copied() {
        match m.get(id) {
            Some(Obj::Stream(s)) if s.dict.is_type("Subtype", "Image") && !masks.contains(&id) && !s.dict.contains("ImageMask") => {
                if !matches!(kind_of(m, s.dict.get("ColorSpace").unwrap_or(&Obj::Null)), Kind::Gray) {
                    if let Some(p) = crate::pixels::decode(m, id, None).filter(|p| !p.stencil) {
                        let gray: Vec<u8> = if p.gray { p.data.clone() } else { p.data.chunks_exact(3).map(|c| ((c[0] as u32 * 299 + c[1] as u32 * 587 + c[2] as u32 * 114) / 1000) as u8).collect() };
                        let mut d = s.dict.clone();
                        for k in ["Filter", "DecodeParms", "Decode", "Length", "Mask", "SMaskInData"] {
                            d.remove(k);
                        }
                        d.set("ColorSpace", name("DeviceGray"));
                        d.set("BitsPerComponent", 8);
                        d.set("Width", p.w);
                        d.set("Height", p.h);
                        pictures.push((id, flate_stream(d, &gray)));
                    }
                }
            }
            Some(o) => {
                if let Some(d) = o.as_dict().filter(|d| d.contains("ShadingType")) {
                    if let Some(new) = gray_blend(&mut spots, d) {
                        blends.push((id, new));
                    }
                }
            }
            None => {}
        }
    }
    for (page, data) in pages_out {
        cstream::set_page_content(m, page, &data);
    }
    for (id, data) in forms_out {
        set_stream(m, id, &data);
    }
    for (id, s) in pictures {
        m.objs.insert(id, Obj::Stream(s));
    }
    for (id, (d, f)) in blends {
        let mut d = d;
        if let Some(f) = f {
            let fid = m.add(f);
            d.set("Function", Obj::Ref(fid));
        }
        match m.objs.get_mut(&id) {
            Some(Obj::Stream(s)) => s.dict = d,
            Some(o) => *o = Obj::Dict(d),
            None => {}
        }
    }
    // Blends written straight into the resources.
    let direct: Vec<(u32, Vec<u8>)> = reach
        .iter()
        .filter_map(|id| m.dict(*id).and_then(|d| d.get("Shading")).and_then(|o| o.as_dict()).map(|sd| (*id, sd.0.iter().filter(|x| matches!(x.1, Obj::Dict(_))).map(|x| x.0.clone()).collect::<Vec<_>>())))
        .flat_map(|(id, keys)| keys.into_iter().map(move |k| (id, k)))
        .collect();
    for (id, key) in direct {
        let Some(Obj::Dict(sd)) = m.dict(id).and_then(|d| d.get("Shading")).and_then(|s| s.as_dict()).and_then(|s| s.0.iter().find(|x| x.0 == key)).map(|x| x.1.clone()) else { continue };
        let mut spots = Spots { m, cache: HashMap::new() };
        let Some((d, f)) = gray_blend(&mut spots, &sd) else { continue };
        let mut d = d;
        if let Some(f) = f {
            let fid = m.add(f);
            d.set("Function", Obj::Ref(fid));
        }
        if let Some(Obj::Dict(s)) = m.dict_mut(id).and_then(|x| x.get_mut("Shading")) {
            s.set(&String::from_utf8_lossy(&key), d);
        }
    }
    Ok(())
}

/// A drawing whose colours are greys.
fn grayed(spots: &mut Spots, data: &[u8], res: &Dict) -> Vec<u8> {
    let m = spots.m;
    let mut insts = cstream::parse(data);
    let mut stack: Vec<[Kind; 2]> = vec![[Kind::Gray, Kind::Gray]];
    for i in insts.iter_mut() {
        let top = stack.len() - 1;
        let line = usize::from(i.op.starts_with(|c: char| c.is_ascii_uppercase()));
        let g = |c: f64| vec![Obj::Real((c * 1000.0).round() / 1000.0)];
        match i.op.as_str() {
            "q" => {
                let s = stack[top].clone();
                stack.push(s);
            }
            "Q" if top > 0 => {
                stack.pop();
            }
            "k" | "K" => {
                i.args = g(gray_of_inks(&nums_of(&i.args)));
                i.op = if line == 1 { "G" } else { "g" }.into();
                stack[top][line] = Kind::Gray;
            }
            "rg" | "RG" => {
                i.args = g(gray_of_rgb(&nums_of(&i.args)));
                i.op = if line == 1 { "G" } else { "g" }.into();
                stack[top][line] = Kind::Gray;
            }
            "g" | "G" => stack[top][line] = Kind::Gray,
            "cs" | "CS" => {
                let Some(Obj::Name(nm)) = i.args.first().cloned() else { continue };
                let k = named_kind(m, res, &nm);
                if matches!(k, Kind::Gray | Kind::Rgb | Kind::Cmyk | Kind::Spot(..)) {
                    i.args = vec![name("DeviceGray")];
                }
                stack[top][line] = k;
            }
            "sc" | "SC" | "scn" | "SCN" => {
                let v = nums_of(&i.args);
                let gray = match &stack[top][line] {
                    Kind::Gray => continue,
                    Kind::Rgb => gray_of_rgb(&v),
                    Kind::Cmyk => gray_of_inks(&v),
                    Kind::Spot(_, sp) => spots.gray(sp, &v),
                    Kind::Other => continue,
                };
                i.args = g(gray);
            }
            _ => {}
        }
    }
    cstream::serialize(&insts)
}

/// A blend (shading) in greys: its space DeviceGray and its function sampled anew. `None` when it is one already
/// or cannot be read. The new function, when there is one, is to be added to the document.
fn gray_blend(spots: &mut Spots, d: &Dict) -> Option<(Dict, Option<Stream>)> {
    let m = spots.m;
    let cs = d.get("ColorSpace")?.clone();
    let kind = kind_of(m, &cs);
    if matches!(kind, Kind::Gray | Kind::Other) {
        return None;
    }
    let t = m.rnum(d.get("ShadingType")).unwrap_or(0.0) as i32;
    let mut out = d.clone();
    out.remove("Background");
    let Some(f) = d.get("Function").cloned() else {
        // Colours at the corners of a mesh: told in greys by a space of their own.
        let n = match &kind {
            Kind::Rgb => 3,
            Kind::Cmyk => 4,
            Kind::Spot(names, _) => names.len().max(1),
            _ => return None,
        };
        let domain: Vec<f64> = (0..n).flat_map(|_| [0.0, 1.0]).collect();
        let per = [0, 64, 17, 9, 5, 4, 3, 3, 3][n.min(8)];
        let at = grid(&domain, per);
        let grays: Vec<u8> = at.iter().map(|x| (one_gray(spots, &kind, x) * 255.0).round() as u8).collect();
        let names: Vec<Obj> = match &kind {
            Kind::Spot(_, sp) => m.resolve(sp).as_array().and_then(|a| a.get(1)).map(|o| match m.resolve(o) { Obj::Array(l) => l.clone(), x => vec![x.clone()] }).unwrap_or_default(),
            Kind::Rgb => ["Red", "Green", "Blue"].iter().map(|s| name(s)).collect(),
            _ => ["Cyan", "Magenta", "Yellow", "Black"].iter().map(|s| name(s)).collect(),
        };
        let s = sampled(&domain, &vec![per; n], &grays);
        let mut dd = out;
        // The colours stay as they are; the space tells them in greys.
        let space = if names.len() == n { name("DeviceN") } else { return None };
        dd.set("ColorSpace", Obj::Array(vec![space, Obj::Array(names), name("DeviceGray"), Obj::Stream(s)]));
        return Some((dd, None));
    };
    let dom: Vec<f64> = d.get("Domain").and_then(|o| m.resolve(o).as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_else(|| if t == 1 { vec![0.0, 1.0, 0.0, 1.0] } else { vec![0.0, 1.0] });
    let dom = if t == 1 { dom } else { dom.into_iter().take(2).collect() };
    let per = if dom.len() == 4 { 33 } else { 256 };
    let at = grid(&dom, per);
    let vals = crate::pdfx::function_values(m, &f, &at)?;
    let grays: Vec<u8> = vals.iter().map(|v| (one_gray(spots, &kind, v) * 255.0).round() as u8).collect();
    let size = vec![per; dom.len() / 2];
    out.set("ColorSpace", name("DeviceGray"));
    out.remove("Function");
    Some((out, Some(sampled(&dom, &size, &grays))))
}

fn one_gray(spots: &mut Spots, kind: &Kind, v: &[f64]) -> f64 {
    match kind {
        Kind::Rgb => gray_of_rgb(v),
        Kind::Cmyk => gray_of_inks(v),
        Kind::Spot(_, sp) => spots.gray(sp, v),
        _ => v.first().copied().unwrap_or(1.0),
    }
}

/// All places of a grid of `per` steps in every direction of `domain`, the first one running fastest.
fn grid(domain: &[f64], per: usize) -> Vec<Vec<f64>> {
    let n = domain.len() / 2;
    (0..per.pow(n as u32))
        .map(|mut i| {
            (0..n)
                .map(|k| {
                    let t = (i % per) as f64 / (per - 1) as f64;
                    i /= per;
                    domain[2 * k] + t * (domain[2 * k + 1] - domain[2 * k])
                })
                .collect()
        })
        .collect()
}

fn sampled(domain: &[f64], size: &[usize], data: &[u8]) -> Stream {
    let d = Dict::new()
        .with("FunctionType", 0)
        .with("Domain", nums(domain))
        .with("Range", nums(&[0.0, 1.0]))
        .with("Size", Obj::Array(size.iter().map(|s| Obj::Int(*s as i64)).collect()))
        .with("BitsPerSample", 8);
    flate_stream(d, data)
}

// ───────────────────────── plates

const PROCESS: [&str; 4] = ["Cyan", "Magenta", "Yellow", "Black"];

/// One plate: a process ink (0–3) or a named one.
#[derive(Clone)]
struct Plate {
    name: String,
    process: Option<usize>,
    overprint: bool,
}

impl Plate {
    /// Whether this plate is one of the inks named.
    fn among(&self, names: &[String]) -> Option<usize> {
        names.iter().position(|nm| nm == &self.name || nm == "All")
    }
}

/// A PostScript calculator function from `n` values to one grey: 1 − the value at `pick`, or white.
fn pick_fn(n: usize, pick: Option<usize>) -> Stream {
    let pops = "pop ".repeat(n);
    let body = match pick {
        Some(j) => format!("{{ {} index {} 1 roll {pops}1 exch sub }}", n - 1 - j, n + 1),
        None => format!("{{ {pops}1 }}"),
    };
    let domain: Vec<f64> = (0..n).flat_map(|_| [0.0, 1.0]).collect();
    Stream { dict: Dict::new().with("FunctionType", 4).with("Domain", nums(&domain)).with("Range", nums(&[0.0, 1.0])), data: Arc::new(body.into_bytes()) }
}

/// Functions made for a plate, kept once each.
struct Fns {
    next: u32,
    made: HashMap<(usize, Option<usize>), u32>,
    objs: Vec<(u32, Obj)>,
}

impl Fns {
    fn get(&mut self, n: usize, pick: Option<usize>) -> Obj {
        if let Some(id) = self.made.get(&(n, pick)) {
            return Obj::Ref(*id);
        }
        let id = self.next;
        self.next += 1;
        self.objs.push((id, Obj::Stream(pick_fn(n, pick))));
        self.made.insert((n, pick), id);
        Obj::Ref(id)
    }
}

/// A colour space as one plate prints it: every colour becomes the grey of this plate's ink (`None`: kept).
fn plate_space(m: &Model, o: &Obj, p: &Plate, fns: &RefCell<Fns>, depth: u32) -> Option<Obj> {
    if depth > 6 {
        return None;
    }
    let process = |n: usize, pick: Option<usize>, names: &[&str]| {
        Obj::Array(vec![name("DeviceN"), Obj::Array(names.iter().map(|s| name(s)).collect()), name("DeviceGray"), fns.borrow_mut().get(n, pick)])
    };
    let cmyk = || process(4, p.process, &PROCESS);
    let gray = || if p.process == Some(3) { None } else { Some(process(1, None, &["Black"])) };
    match o {
        Obj::Name(nm) => match nm.as_slice() {
            b"DeviceCMYK" | b"CMYK" => Some(cmyk()),
            b"DeviceGray" | b"G" | b"CalGray" => gray(),
            _ => None,
        },
        Obj::Ref(r) => {
            // Followed only to tell what it is; the object itself is changed where it stands.
            let t = m.get(*r)?;
            if matches!(t, Obj::Name(_)) { plate_space(m, t, p, fns, depth + 1) } else { None }
        }
        Obj::Array(a) => {
            let Some(Obj::Name(k)) = a.first().map(|x| m.resolve(x)) else { return None };
            match k.as_slice() {
                b"ICCBased" => match a.get(1).and_then(|s| m.rdict(s)).and_then(|d| m.rnum(d.get("N"))).unwrap_or(3.0) as i32 {
                    4 => Some(cmyk()),
                    1 => gray(),
                    _ => None,
                },
                b"Separation" => {
                    let nm = ink_name(m, a.get(1));
                    let pick = (nm != "None" && (nm == p.name || nm == "All")).then_some(0);
                    Some(Obj::Array(vec![name("Separation"), a.get(1).cloned().unwrap_or(name("None")), name("DeviceGray"), fns.borrow_mut().get(1, pick)]))
                }
                b"DeviceN" => {
                    let names: Vec<String> = m.rarray(a.get(1)).map(|l| l.iter().map(|x| ink_name(m, Some(x))).collect()).unwrap_or_default();
                    let pick = p.among(&names);
                    let mut out = vec![name("DeviceN"), a.get(1).cloned().unwrap_or(Obj::Array(vec![])), name("DeviceGray"), fns.borrow_mut().get(names.len().max(1), pick)];
                    if let Some(attrs) = a.get(4) {
                        out.push(attrs.clone());
                    }
                    Some(Obj::Array(out))
                }
                b"Indexed" | b"I" => {
                    let base = a.get(1)?;
                    let nb = plate_space(m, m.resolve(base), p, fns, depth + 1)?;
                    let mut out = a.clone();
                    out[1] = nb;
                    Some(Obj::Array(out))
                }
                b"Pattern" => {
                    let under = a.get(1)?;
                    let nu = plate_space(m, m.resolve(under), p, fns, depth + 1)?;
                    Some(Obj::Array(vec![name("Pattern"), nu]))
                }
                _ => None,
            }
        }
        _ => None,
    }
}

/// Every colour space of the document as the plate prints it (objects, resources, pictures, blends).
fn plate_spaces(m: &mut Model, p: &Plate) {
    let next = m.objs.keys().copied().max().unwrap_or(0) + 1;
    let fns = RefCell::new(Fns { next, made: HashMap::new(), objs: Vec::new() });
    let mut changes: Vec<(u32, Obj)> = Vec::new();
    for (&id, o) in &m.objs {
        // A space that is an object of its own.
        if let Obj::Array(a) = o {
            if matches!(a.first(), Some(Obj::Name(k)) if matches!(k.as_slice(), b"Separation" | b"DeviceN" | b"Indexed" | b"ICCBased" | b"Pattern")) {
                if let Some(new) = plate_space(m, o, p, &fns, 0) {
                    changes.push((id, new));
                }
                continue;
            }
        }
        // Spaces named inside dictionaries.
        let mut copy = o.clone();
        if walk_spaces(m, &mut copy, p, &fns, 0) {
            changes.push((id, copy));
        }
    }
    for (id, o) in changes {
        m.objs.insert(id, o);
    }
    let made = fns.into_inner();
    for (id, o) in made.objs {
        m.objs.insert(id, o);
    }
    m.next = m.next.max(made.next);
}

/// Changes the spaces of `/ColorSpace` entries inside `o` (resource dictionaries, pictures, blends).
fn walk_spaces(m: &Model, o: &mut Obj, p: &Plate, fns: &RefCell<Fns>, depth: u32) -> bool {
    if depth > 16 {
        return false;
    }
    let mut changed = false;
    let dict = match o {
        Obj::Dict(d) => d,
        Obj::Stream(s) => &mut s.dict,
        Obj::Array(a) => {
            for x in a.iter_mut() {
                changed |= walk_spaces(m, x, p, fns, depth + 1);
            }
            return changed;
        }
        _ => return false,
    };
    for (k, v) in dict.0.iter_mut() {
        if k == b"ColorSpace" {
            match v {
                // Resources: names → spaces.
                Obj::Dict(spaces) => {
                    for (_, s) in spaces.0.iter_mut() {
                        if !matches!(s, Obj::Ref(_)) || matches!(s, Obj::Ref(r) if matches!(m.get(*r), Some(Obj::Name(_)))) {
                            if let Some(new) = plate_space(m, s, p, fns, 0) {
                                *s = new;
                                changed = true;
                            }
                        }
                    }
                }
                Obj::Name(_) | Obj::Array(_) => {
                    if let Some(new) = plate_space(m, v, p, fns, 0) {
                        *v = new;
                        changed = true;
                    }
                }
                _ => {}
            }
        } else if k != b"Parent" {
            changed |= walk_spaces(m, v, p, fns, depth + 1);
        }
    }
    changed
}

/// Overprinting as the graphics state says: fill, stroke, and the mode for process inks.
#[derive(Clone, Copy, Default)]
struct Over {
    fill: bool,
    stroke: bool,
    mode: i64,
}

/// What a colour gives this plate: its value, and whether it leaves the plate alone when overprinting.
#[derive(Clone)]
enum Col {
    Gray(f64),
    Cmyk([f64; 4]),
    Named(Kind, Vec<f64>),
}

impl Col {
    /// Whether painting with it leaves this plate as it is (`over`: overprinting is on; `mode`: OPM).
    fn spares(&self, p: &Plate, over: bool, mode: i64) -> bool {
        if !over {
            return false;
        }
        match self {
            Col::Gray(_) => p.process != Some(3),
            Col::Cmyk(c) => match p.process {
                Some(i) => mode == 1 && c[i] == 0.0,
                None => true,
            },
            Col::Named(Kind::Spot(names, _), v) => match p.among(names) {
                Some(_) if names.len() == 1 && names[0] == "None" => true,
                Some(j) => v.get(j).is_none() && false,
                None => !names.iter().any(|n| n == "All"),
            },
            Col::Named(Kind::Cmyk, v) => match p.process {
                Some(i) => mode == 1 && v.get(i).copied().unwrap_or(0.0) == 0.0,
                None => true,
            },
            Col::Named(Kind::Gray, _) => p.process != Some(3),
            Col::Named(..) => false,
        }
    }
}

/// The drawing as one plate prints it: process colours as the grey of this ink, and (with overprinting) what
/// leaves the plate alone not painted at all.
fn plate_content(m: &Model, data: &[u8], res: &Dict, p: &Plate) -> Vec<u8> {
    let insts = cstream::parse(data);
    let gs_over = |nm: &[u8], o: &mut Over| {
        let Some(d) = res_entry(m, res, "ExtGState", nm).and_then(|x| m.rdict(&x).cloned()) else { return };
        let b = |k: &str| match d.get(k).map(|x| m.resolve(x)) {
            Some(Obj::Bool(v)) => Some(*v),
            _ => None,
        };
        if let Some(v) = b("OP") {
            o.stroke = v;
            o.fill = b("op").unwrap_or(v);
        } else if let Some(v) = b("op") {
            o.fill = v;
        }
        if let Some(mode) = d.get("OPM").and_then(|x| m.resolve(x).as_f64()) {
            o.mode = mode as i64;
        }
    };
    #[derive(Clone)]
    struct St {
        fill: Col,
        stroke: Col,
        over: Over,
        /// What the drawing has been told: fill and stroke shown (`OmniOv..`).
        shown: (bool, bool),
    }
    let mut stack = vec![St { fill: Col::Gray(0.0), stroke: Col::Gray(0.0), over: Over::default(), shown: (true, true) }];
    let mut out: Vec<Inst> = Vec::with_capacity(insts.len() + 16);
    let value = |c: &Col| -> f64 {
        match c {
            Col::Gray(g) => if p.process == Some(3) { 1.0 - g } else { 0.0 },
            Col::Cmyk(v) => p.process.map_or(0.0, |i| v[i]),
            _ => 0.0,
        }
    };
    let state = |n: (bool, bool)| Inst { args: vec![name(&format!("OmniOv{}{}", u8::from(n.0), u8::from(n.1)))], op: "gs".into(), raw: None };
    for mut i in insts {
        let top = stack.len() - 1;
        let line = i.op.starts_with(|c: char| c.is_ascii_uppercase());
        let mut recheck = true;
        match i.op.as_str() {
            "q" => {
                let s = stack[top].clone();
                stack.push(s);
                recheck = false;
            }
            "Q" => {
                if top > 0 {
                    stack.pop();
                }
                out.push(i);
                continue;
            }
            "gs" => {
                if let Some(Obj::Name(nm)) = i.args.first() {
                    gs_over(nm, &mut stack[top].over);
                }
            }
            "g" | "G" => {
                let g = nums_of(&i.args).first().copied().unwrap_or(0.0);
                let c = Col::Gray(g);
                i.args = vec![Obj::Real(1.0 - value(&c))];
                if line { stack[top].stroke = c } else { stack[top].fill = c }
            }
            "k" | "K" => {
                let v = nums_of(&i.args);
                let c = Col::Cmyk([0, 1, 2, 3].map(|k| v.get(k).copied().unwrap_or(0.0)));
                i.args = vec![Obj::Real(1.0 - value(&c))];
                i.op = if line { "G" } else { "g" }.into();
                if line { stack[top].stroke = c } else { stack[top].fill = c }
            }
            "rg" | "RG" => {
                let v = nums_of(&i.args);
                // Left only where the page could not be put in inks: a plain conversion.
                let g = |i: usize| v.get(i).copied().unwrap_or(0.0);
                let k = 1.0 - g(0).max(g(1)).max(g(2));
                let ink = |x: f64| if k >= 1.0 { 0.0 } else { (1.0 - x - k) / (1.0 - k) };
                let c = Col::Cmyk([ink(g(0)), ink(g(1)), ink(g(2)), k]);
                i.args = vec![Obj::Real(1.0 - value(&c))];
                i.op = if line { "G" } else { "g" }.into();
                if line { stack[top].stroke = c } else { stack[top].fill = c }
            }
            "cs" | "CS" => {
                if let Some(Obj::Name(nm)) = i.args.first().cloned() {
                    let k = named_kind(m, res, &nm);
                    // Spaces named straight in the drawing have no resource to change: grey instead.
                    if matches!(nm.as_slice(), b"DeviceCMYK" | b"DeviceGray" | b"DeviceRGB") {
                        i.args = vec![name("DeviceGray")];
                    }
                    let c = match k {
                        Kind::Gray => Col::Gray(0.0),
                        Kind::Cmyk if nm == b"DeviceCMYK" => Col::Cmyk([0.0, 0.0, 0.0, 1.0]),
                        k => Col::Named(k, Vec::new()),
                    };
                    if line { stack[top].stroke = c } else { stack[top].fill = c }
                }
            }
            "sc" | "SC" | "scn" | "SCN" => {
                let v = nums_of(&i.args);
                let now = if line { stack[top].stroke.clone() } else { stack[top].fill.clone() };
                let c = match now {
                    Col::Gray(_) => {
                        let c = Col::Gray(v.first().copied().unwrap_or(0.0));
                        i.args = vec![Obj::Real(1.0 - value(&c))];
                        c
                    }
                    Col::Cmyk(_) => {
                        let c = Col::Cmyk([0, 1, 2, 3].map(|k| v.get(k).copied().unwrap_or(0.0)));
                        i.args = vec![Obj::Real(1.0 - value(&c))];
                        c
                    }
                    Col::Named(k, _) => Col::Named(k, v),
                };
                if line { stack[top].stroke = c } else { stack[top].fill = c }
            }
            // Pictures, forms and blends: drawn whole, never left out.
            "Do" | "sh" | "BI" => {
                if stack[top].shown != (true, true) {
                    out.push(Inst { args: vec![], op: "q".into(), raw: None });
                    out.push(state((true, true)));
                    out.push(i);
                    out.push(Inst { args: vec![], op: "Q".into(), raw: None });
                    continue;
                }
                recheck = false;
            }
            _ => recheck = false,
        }
        out.push(i);
        if recheck && p.overprint {
            let s = &stack[top];
            let want = (!s.fill.spares(p, s.over.fill, s.over.mode), !s.stroke.spares(p, s.over.stroke, s.over.mode));
            if want != s.shown {
                out.push(state(want));
                stack[top].shown = want;
            }
        }
    }
    cstream::serialize(&out)
}

/// The resources that hide filling or stroking (for overprinting).
fn hiding_states(m: &mut Model, res: &mut Dict) {
    let mut sub = res.get("ExtGState").and_then(|o| m.rdict(o)).cloned().unwrap_or_default();
    for (f, s) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
        sub.set(&format!("OmniOv{f}{s}"), Dict::new().with("Type", name("ExtGState")).with("ca", f as f64).with("CA", s as f64));
    }
    res.set("ExtGState", sub);
}

/// A copy of the page reduced to what one plate prints, as a file to draw.
fn plate_file(c: &Model, p: &Plate) -> Result<hayro::hayro_syntax::Pdf, String> {
    let mut m = c.clone();
    let page = m.pages[0];
    // The drawings first (they read the spaces as the file has them), then the spaces.
    let res = page_res(&m, page);
    let mut list = Vec::new();
    drawings(&m, &res, &mut list, &mut HashSet::new(), 0);
    let data = cstream::page_content(&m, page)?;
    let new_page = plate_content(&m, &data, &res, p);
    let mut forms = Vec::new();
    for (id, r) in &list {
        if let Some(d) = stream_data(&m, *id) {
            forms.push((*id, plate_content(&m, &d, r, p)));
        }
    }
    cstream::set_page_content(&mut m, page, &new_page);
    let mut res = page_res(&m, page);
    hiding_states(&mut m, &mut res);
    if let Some(d) = m.dict_mut(page) {
        d.set("Resources", res);
    }
    for (id, data) in forms {
        set_stream(&mut m, id, &data);
        // Its own resources get the hiding states too (inherited ones are the page's).
        let own = match m.get(id) {
            Some(Obj::Stream(s)) => s.dict.get("Resources").cloned(),
            _ => None,
        };
        let mut r = own.as_ref().and_then(|o| m.rdict(o)).cloned().unwrap_or_else(|| page_res(&m, page));
        hiding_states(&mut m, &mut r);
        if let Some(Obj::Stream(s)) = m.objs.get_mut(&id) {
            s.dict.set("Resources", r);
        }
    }
    plate_spaces(&mut m, p);
    hayro::hayro_syntax::Pdf::new(m.write()).map_err(crate::api::load_error)
}

/// The inks a document in inks uses besides the four process ones.
fn spot_names(m: &Model) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |nm: String| {
        if !nm.is_empty() && !["All", "None"].contains(&nm.as_str()) && !PROCESS.contains(&nm.as_str()) && !out.contains(&nm) {
            out.push(nm);
        }
    };
    fn walk(m: &Model, o: &Obj, add: &mut dyn FnMut(String), depth: u32) {
        if depth > 16 {
            return;
        }
        match o {
            Obj::Array(a) => {
                match a.first() {
                    Some(Obj::Name(k)) if k == b"Separation" => add(ink_name(m, a.get(1))),
                    Some(Obj::Name(k)) if k == b"DeviceN" => {
                        for x in m.rarray(a.get(1)).into_iter().flatten() {
                            add(ink_name(m, Some(x)));
                        }
                    }
                    _ => {}
                }
                a.iter().for_each(|x| walk(m, x, add, depth + 1));
            }
            Obj::Dict(d) => d.0.iter().filter(|x| x.0 != b"Parent").for_each(|x| walk(m, &x.1, add, depth + 1)),
            Obj::Stream(s) => s.dict.0.iter().for_each(|x| walk(m, &x.1, add, depth + 1)),
            _ => {}
        }
    }
    for o in m.objs.values() {
        walk(m, o, &mut add, 0);
    }
    out
}

/// The look of 100 % of a named ink: its tint transform at 1, on the screen.
fn spot_look(m: &Model, nm: &str) -> [f64; 3] {
    for o in m.objs.values() {
        let Obj::Array(a) = o else { continue };
        if !matches!(a.first(), Some(Obj::Name(k)) if k == b"Separation") || ink_name(m, a.get(1)) != nm {
            continue;
        }
        if let (Some(alt), Some(f)) = (a.get(2), a.get(3)) {
            if let Some(v) = crate::pdfx::function_values(m, f, &[vec![1.0]]).and_then(|v| v.into_iter().next()) {
                return match kind_of(m, alt) {
                    Kind::Cmyk => crate::pdfx::screen_of_inks([0, 1, 2, 3].map(|i| v.get(i).copied().unwrap_or(0.0))),
                    Kind::Rgb => [0, 1, 2].map(|i| v.get(i).copied().unwrap_or(0.0)),
                    Kind::Gray => [v.first().copied().unwrap_or(0.0); 3],
                    _ => [0.5; 3],
                };
            }
        }
    }
    [0.5; 3]
}

fn hex(c: [f64; 3]) -> String {
    crate::content::color_hex(c)
}

fn png_of(w: u32, h: u32, data: &[u8], color: png::ColorType) -> Result<String, String> {
    let mut out = Vec::new();
    {
        let mut e = png::Encoder::new(&mut out, w, h);
        e.set_color(color);
        e.set_depth(png::BitDepth::Eight);
        let mut wr = e.write_header().map_err(|x| x.to_string())?;
        wr.write_image_data(data).map_err(|x| x.to_string())?;
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(out))
}

/// `pdf.separations { id, page, scale?: 1, overprint?: true, dpi?: 150 }`: the page as the press prints it. Every ink
/// of the page (the four process inks, then named ones) as a plate of greys (white: no ink), the page put
/// together from them in the printing condition's colours, how much of the page each ink covers and the most
/// ink anywhere (total area coverage, %).
pub fn separations(m: &Model, pi: usize, args: &Value) -> Result<Value, String> {
    if pi >= m.pages.len() {
        return Err("page out of range".into());
    }
    let scale = f64_arg(args, "scale", 1.0).clamp(0.05, 4.0);
    let over = args.get("overprint").and_then(|x| x.as_bool()).unwrap_or(true);
    let dpi = f64_arg(args, "dpi", 150.0).clamp(36.0, 600.0);
    let mut c = m.clone();
    crate::edit::keep(&mut c, &[pi])?;
    crate::pdfx::to_inks(&mut c, &[0], dpi, true)?;
    let mut names: Vec<String> = PROCESS.iter().map(|s| s.to_string()).collect();
    names.extend(spot_names(&c));
    let mut plates: Vec<Vec<u8>> = Vec::new();
    let (mut w, mut h) = (0u32, 0u32);
    for (k, nm) in names.iter().enumerate() {
        let p = Plate { name: nm.clone(), process: (k < 4).then_some(k), overprint: over };
        let pdf = plate_file(&c, &p)?;
        let pix = crate::api::render_pixmap(&pdf, 0, scale, false)?;
        (w, h) = (pix.width() as u32, pix.height() as u32);
        let tint: Vec<u8> = pix.data_as_u8_slice().chunks_exact(4).map(|px| 255 - px[0].min(px[1]).min(px[2])).collect();
        plates.push(tint);
    }
    // The page put together: process inks through the printing condition, named inks over them.
    let looks: Vec<[f64; 3]> = names.iter().skip(4).map(|nm| spot_look(&c, nm)).collect();
    let mut cache: HashMap<u32, [u8; 3]> = HashMap::new();
    let count = (w * h) as usize;
    let mut rgb = Vec::with_capacity(count * 3);
    let mut most = 0u32;
    let mut cover = vec![0u64; names.len()];
    for i in 0..count {
        let t = [plates[0][i], plates[1][i], plates[2][i], plates[3][i]];
        let key = u32::from_be_bytes(t);
        let base = *cache.entry(key).or_insert_with(|| crate::pdfx::screen_of_inks(t.map(|v| f64::from(v) / 255.0)).map(|v| (v * 255.0).round() as u8));
        let mut px = base.map(f64::from);
        let mut sum = 0u32;
        for (k, plate) in plates.iter().enumerate() {
            let v = plate[i];
            sum += u32::from(v);
            if v > 4 {
                cover[k] += 1;
            }
            if k >= 4 && v > 0 {
                let a = f64::from(v) / 255.0;
                let l = looks[k - 4];
                (0..3).for_each(|j| px[j] *= 1.0 - a * (1.0 - l[j]));
            }
        }
        most = most.max(sum);
        rgb.extend(px.map(|v| v.round().clamp(0.0, 255.0) as u8));
    }
    let inks: Vec<Value> = names
        .iter()
        .enumerate()
        .map(|(k, nm)| {
            let look = if k < 4 { crate::pdfx::screen_of_inks([0, 1, 2, 3].map(|j| if j == k { 1.0 } else { 0.0 })) } else { looks[k - 4] };
            json!({ "name": nm, "kind": if k < 4 { "process" } else { "spot" }, "color": hex(look), "coverage": r2(cover[k] as f64 * 100.0 / count.max(1) as f64) })
        })
        .collect();
    let plates_png = plates.iter().map(|p| png_of(w, h, &p.iter().map(|v| 255 - v).collect::<Vec<u8>>(), png::ColorType::Grayscale)).collect::<Result<Vec<_>, _>>()?;
    Ok(json!({
        "width": w, "height": h, "inks": inks, "plates": plates_png,
        "preview": png_of(w, h, &rgb, png::ColorType::Rgb)?,
        "tac": r2(f64::from(most) * 100.0 / 255.0),
    }))
}

// ───────────────────────── see-through places

/// `pdf.transparency { id, page }`: `{ rects }`, the see-through places of the page in view space (what flattening
/// turns into pictures).
pub fn transparency(m: &Model, pi: usize) -> Result<Value, String> {
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let view = View::of(m, page);
    let rects: Vec<[f64; 4]> = crate::pdfx::see_through(m, pi)?.into_iter().map(|r| view.rect_to_view(r).map(r2)).collect();
    Ok(json!({ "rects": rects }))
}

/// `flattenTransparency { pages?, dpi?: 300 }`: see-through things merged into pictures; the notes say how many.
pub fn flatten_transparency(m: &mut Model, v: &Value) -> Result<(), String> {
    let pages = pages_arg(m, v, "pages")?;
    let n = crate::pdfx::flatten_see_through(m, &pages, f64_arg(v, "dpi", 300.0).clamp(72.0, 600.0))?;
    m.notes.push(json!({ "op": "flattenTransparency", "pictures": n }));
    Ok(())
}

// ───────────────────────── page transitions and articles

const STYLES: [&str; 12] = ["Split", "Blinds", "Box", "Wipe", "Dissolve", "Glitter", "R", "Fly", "Push", "Cover", "Uncover", "Fade"];

/// `pdf.transitions { id }`: for each page `{ page, style, duration, dimension, motion, direction, scale, advance }`
/// of the pages that say how they come on screen (`/Trans`) or how long they stay (`/Dur`).
pub fn transitions(m: &Model) -> Value {
    let mut out = Vec::new();
    for (i, &p) in m.pages.iter().enumerate() {
        let Some(d) = m.dict(p) else { continue };
        let t = d.get("Trans").and_then(|o| m.rdict(o));
        let dur = m.rnum(d.get("Dur"));
        if t.is_none() && dur.is_none() {
            continue;
        }
        let mut v = json!({ "page": i });
        if let Some(t) = t {
            let nm = |k: &str| t.name(k).map(|x| String::from_utf8_lossy(x).into_owned());
            v["style"] = json!(nm("S").unwrap_or_else(|| "R".into()));
            v["duration"] = json!(m.rnum(t.get("D")).unwrap_or(1.0));
            v["dimension"] = json!(nm("Dm").unwrap_or_else(|| "H".into()));
            v["motion"] = json!(nm("M").unwrap_or_else(|| "I".into()));
            v["direction"] = match t.get("Di").map(|o| m.resolve(o)) {
                Some(Obj::Name(x)) => json!(String::from_utf8_lossy(x)),
                Some(o) => json!(o.as_f64().unwrap_or(0.0)),
                None => json!(0),
            };
            v["scale"] = json!(m.rnum(t.get("SS")).unwrap_or(1.0));
        }
        if let Some(s) = dur {
            v["advance"] = json!(s);
        }
        out.push(v);
    }
    json!(out)
}

/// `setTransition { pages?, style, duration?, dimension?, motion?, direction?, advance? }` (`style` "None" takes it away).
pub fn set_transition(m: &mut Model, v: &Value) -> Result<(), String> {
    let style = v.get("style").and_then(|x| x.as_str()).unwrap_or("R");
    if style != "None" && !STYLES.contains(&style) {
        return Err(format!("setTransition.style: {style} is not a transition"));
    }
    let mut t = Dict::new().with("Type", name("Trans")).with("S", name(style)).with("D", f64_arg(v, "duration", 1.0).clamp(0.0, 60.0));
    for (k, key, ok) in [("dimension", "Dm", ["H", "V"]), ("motion", "M", ["I", "O"])] {
        if let Some(x) = v.get(k).and_then(|x| x.as_str()).filter(|x| ok.contains(x)) {
            t.set(key, name(x));
        }
    }
    if let Some(d) = v.get("direction").and_then(|x| x.as_f64()) {
        t.set("Di", d as i64);
    }
    for pi in pages_arg(m, v, "pages")? {
        let page = m.pages[pi];
        let d = m.dict_mut(page).ok_or("no page")?;
        if style == "None" {
            d.remove("Trans");
        } else {
            d.set("Trans", t.clone());
        }
        match v.get("advance").and_then(|x| x.as_f64()) {
            Some(s) if s > 0.0 => d.set("Dur", s),
            Some(_) => {
                d.remove("Dur");
            }
            None => {}
        }
    }
    Ok(())
}

/// `pdf.articles { id }`: the article threads, `[{ title, beads: [{ page, rect }] }]` (view space).
pub fn articles(m: &Model) -> Value {
    let pages: HashMap<u32, usize> = m.pages.iter().enumerate().map(|(i, p)| (*p, i)).collect();
    let mut out = Vec::new();
    for t in m.catalog().and_then(|c| m.rarray(c.get("Threads"))).into_iter().flatten() {
        let Some(td) = m.rdict(t) else { continue };
        let title = td
            .get("I")
            .and_then(|o| m.rdict(o))
            .and_then(|i| i.get("Title"))
            .and_then(|o| m.resolve(o).as_str_bytes())
            .map(crate::obj::decode_text)
            .unwrap_or_default();
        let first = td.get("F").and_then(|o| o.as_ref_id());
        let mut beads = Vec::new();
        let mut at = first;
        let mut seen = HashSet::new();
        while let Some(b) = at.filter(|b| seen.insert(*b) && seen.len() < 5000) {
            let Some(bd) = m.dict(b) else { break };
            if let (Some(pg), Some(r)) = (bd.get("P").and_then(|o| o.as_ref_id()).and_then(|p| pages.get(&p)), m.rect(bd.get("R"))) {
                let view = View::of(m, m.pages[*pg]);
                beads.push(json!({ "page": pg, "rect": view.rect_to_view(r).map(r2) }));
            }
            at = bd.get("N").and_then(|o| o.as_ref_id()).filter(|n| Some(*n) != first);
        }
        if !beads.is_empty() {
            out.push(json!({ "title": title, "beads": beads }));
        }
    }
    json!(out)
}

/// `addArticle { title, beads: [{ page, rect }] }`: a thread through boxes of the pages, read in that order.
pub fn add_article(m: &mut Model, v: &Value) -> Result<(), String> {
    let beads = v.get("beads").and_then(|x| x.as_array()).filter(|a| !a.is_empty()).ok_or("addArticle.beads missing")?;
    let title = v.get("title").and_then(|x| x.as_str()).unwrap_or("");
    let thread = m.add(Dict::new().with("Type", name("Thread")).with("I", Dict::new().with("Title", crate::obj::text(title))));
    let mut ids = Vec::new();
    for b in beads {
        let pi = b.get("page").and_then(|x| x.as_u64()).ok_or("bead.page missing")? as usize;
        let page = *m.pages.get(pi).ok_or("bead.page out of range")?;
        let r = b.get("rect").and_then(rect_arg).ok_or("bead.rect must be [x, y, w, h]")?;
        let u = View::of(m, page).rect_to_user(r);
        let id = m.add(Dict::new().with("Type", name("Bead")).with("T", Obj::Ref(thread)).with("P", Obj::Ref(page)).with("R", nums(&u)));
        ids.push((id, page));
    }
    let k = ids.len();
    for (i, &(id, page)) in ids.iter().enumerate() {
        let (next, prev) = (ids[(i + 1) % k].0, ids[(i + k - 1) % k].0);
        if let Some(d) = m.dict_mut(id) {
            d.set("N", Obj::Ref(next));
            d.set("V", Obj::Ref(prev));
        }
        let list = m.dict(page).and_then(|d| m.rarray(d.get("B"))).cloned().unwrap_or_default();
        let mut list = list;
        list.push(Obj::Ref(id));
        if let Some(d) = m.dict_mut(page) {
            d.set("B", Obj::Array(list));
        }
    }
    if let Some(d) = m.dict_mut(thread) {
        d.set("F", Obj::Ref(ids[0].0));
    }
    let root = m.root;
    let mut threads = m.catalog().and_then(|c| m.rarray(c.get("Threads"))).cloned().unwrap_or_default();
    threads.push(Obj::Ref(thread));
    if let Some(c) = m.dict_mut(root) {
        c.set("Threads", Obj::Array(threads));
    }
    Ok(())
}

// ───────────────────────── headers and footers set before

/// `pdf.headerFooter { id }`: the settings of the headers and footers this program put on the pages
/// (`null` when there are none), with the pages that carry them.
pub fn header_footer_read(m: &Model) -> Value {
    let mut found: Option<Value> = None;
    let mut pages = Vec::new();
    for (i, &p) in m.pages.iter().enumerate() {
        let Ok(c) = cstream::page_content(m, p) else { continue };
        let insts = cstream::parse(&c);
        let mut here = false;
        for inst in insts.iter().filter(|x| x.op == "BDC") {
            let Some(Obj::Dict(d)) = inst.args.get(1) else { continue };
            let Some(s) = d.get("OmniHF").and_then(|o| o.as_str_bytes()) else { continue };
            here = true;
            if found.is_none() {
                found = serde_json::from_slice(&crate::obj::decode_text(s).into_bytes()).ok();
            }
        }
        if here {
            pages.push(i);
        }
    }
    match found {
        Some(mut v) => {
            v["pages"] = json!(pages);
            v
        }
        None => Value::Null,
    }
}

/// The standard font of a family (`serif`, `mono`; the sans one comes from [`crate::fonts::Writer`]).
pub fn standard_base(family: &str, bold: bool) -> Option<&'static str> {
    Some(match (family, bold) {
        ("serif", false) => "Times-Roman",
        ("serif", true) => "Times-Bold",
        ("mono", false) => "Courier",
        ("mono", true) => "Courier-Bold",
        _ => return None,
    })
}

/// A standard font object (Western letters).
pub fn standard_font(m: &mut Model, base: &str) -> u32 {
    m.add(Dict::new().with("Type", name("Font")).with("Subtype", name("Type1")).with("BaseFont", name(base)).with("Encoding", name("WinAnsiEncoding")))
}

/// The width of a text in a standard font, 1/1000 em.
pub fn standard_text_width(base: &str, s: &str) -> f64 {
    let mono = base.starts_with("Courier");
    winansi(s).iter().map(|c| standard_width(base.as_bytes(), *c).unwrap_or(if mono { 600.0 } else { 500.0 })).sum()
}

/// A serif or fixed-width standard font for a text in Western letters: the font object, the text as codes, and
/// its width (1/1000 em). `None` for other families or other letters.
pub fn standard_face(m: &mut Model, family: &str, bold: bool, s: &str) -> Option<(u32, Vec<u8>, f64)> {
    if !crate::fonts::standard_can_show(s) {
        return None;
    }
    let base = standard_base(family, bold)?;
    Some((standard_font(m, base), winansi(s), standard_text_width(base, s)))
}

// ───────────────────────── the JSON methods and ops of this module

pub fn call(method: &str, args: &Value) -> Option<Result<Value, String>> {
    use crate::api::with_doc;
    let page = |args: &Value| args.get("page").and_then(|x| x.as_u64()).map(|x| x as usize).ok_or_else(|| "page missing".to_string());
    Some(match method {
        "pdf.boxes" => with_doc(args, |_, d| boxes(&d.model, page(args)?)),
        "pdf.separations" => with_doc(args, |_, d| Ok(d.model.clone())).and_then(|m| separations(&m, page(args)?, args)),
        "pdf.transparency" => with_doc(args, |_, d| Ok(d.model.clone())).and_then(|m| transparency(&m, page(args)?)),
        "pdf.transitions" => with_doc(args, |_, d| Ok(transitions(&d.model))),
        "pdf.articles" => with_doc(args, |_, d| Ok(articles(&d.model))),
        "pdf.headerFooter" => with_doc(args, |_, d| Ok(header_footer_read(&d.model))),
        _ => return None,
    })
}

pub fn op(m: &mut Model, kind: &str, v: &Value) -> Option<Result<(), String>> {
    Some(match kind {
        "setBoxes" => set_boxes(m, v),
        "printerMarks" => printer_marks(m, v),
        "fixHairlines" => fix_hairlines(m, v),
        "convertColors" => convert_colors(m, v),
        "flattenTransparency" => flatten_transparency(m, v),
        "setTransition" => set_transition(m, v),
        "addArticle" => add_article(m, v),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one_page(content: &[u8]) -> Model {
        let mut m = crate::edit::empty_model();
        let c = m.add(flate_stream(Dict::new(), content));
        let p = m.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 200.0, 300.0])).with("Contents", Obj::Ref(c)));
        m.pages.push(p);
        m.sync_pages();
        m
    }

    #[test]
    fn boxes_are_set_and_read_in_view_space() {
        let mut m = one_page(b"");
        set_boxes(&mut m, &json!({ "trim": [10, 20, 100, 200], "bleed": [5, 15, 110, 210] })).unwrap();
        let b = boxes(&m, 0).unwrap();
        assert_eq!(b["trim"], json!([10.0, 20.0, 100.0, 200.0]));
        assert_eq!(b["bleed"], json!([5.0, 15.0, 110.0, 210.0]));
        assert!(b["own"].as_array().unwrap().contains(&json!("trim")));
        set_boxes(&mut m, &json!({ "trim": null })).unwrap();
        assert!(!boxes(&m, 0).unwrap()["own"].as_array().unwrap().contains(&json!("trim")));
        assert!(set_boxes(&mut m, &json!({ "art": [500, 500, 10, 10] })).is_err());
    }

    #[test]
    fn marks_grow_the_sheet_around_the_trim() {
        let mut m = one_page(b"0 0 1 rg 0 0 200 300 re f");
        printer_marks(&mut m, &json!({ "label": "a.pdf", "date": "2026-12-21" })).unwrap();
        let d = m.dict(m.pages[0]).unwrap();
        let media = m.rect(d.get("MediaBox")).unwrap();
        assert!(media[0] < -20.0 && media[2] > 220.0, "{media:?}");
        assert_eq!(m.rect(d.get("TrimBox")).unwrap(), [0.0, 0.0, 200.0, 300.0]);
        let c = String::from_utf8_lossy(&cstream::page_content(&m, m.pages[0]).unwrap()).into_owned();
        assert!(c.contains("OmniMarks") && c.contains(" re f"), "{c}");
        assert!(crate::pdfx::check(&m, crate::pdfx::Level::X4).iter().all(|i| i.code != "boxes"));
    }

    #[test]
    fn hairlines_become_thicker_where_the_drawing_is_scaled() {
        let mut m = one_page(b"0 w 0 0 m 10 10 l S q 0.1 0 0 0.1 0 0 cm 1 w 0 0 m 10 10 l S Q 2 w 0 0 m 1 1 l S");
        fix_hairlines(&mut m, &json!({})).unwrap();
        assert_eq!(m.notes.last().unwrap()["fixed"], json!(2));
        let c = String::from_utf8_lossy(&cstream::page_content(&m, m.pages[0]).unwrap()).into_owned();
        assert!(c.contains("0.5 w") && c.contains("5 w") && c.contains("2 w"), "{c}");
    }

    #[test]
    fn colours_become_greys() {
        let mut m = one_page(b"1 0 0 rg 0 0 50 50 re f 0 0 1 RG 0 0 m 9 9 l S");
        convert_colors(&mut m, &json!({ "to": "gray" })).unwrap();
        let c = String::from_utf8_lossy(&cstream::page_content(&m, m.pages[0]).unwrap()).into_owned();
        assert!(!c.contains(" rg") && !c.contains(" k\n") && !c.contains(" K\n") && c.contains(" g") && c.contains(" G"), "{c}");
    }

    #[test]
    fn plates_tell_the_inks_apart() {
        // Cyan alone on the left, black overprinting yellow on the right.
        let mut m = one_page(b"1 0 0 0 k 0 0 100 300 re f 0 0 1 0 k 100 0 100 300 re f /GS1 gs 0 0 0 1 k 100 0 100 150 re f");
        let page = m.pages[0];
        let gs = Dict::new().with("Type", name("ExtGState")).with("op", true).with("OP", true).with("OPM", 1);
        m.dict_mut(page).unwrap().set("Resources", Dict::new().with("ExtGState", Dict::new().with("GS1", gs)));
        let r = separations(&m, 0, &json!({ "scale": 0.25 })).unwrap();
        let inks: Vec<&str> = r["inks"].as_array().unwrap().iter().map(|i| i["name"].as_str().unwrap()).collect();
        assert_eq!(inks, ["Cyan", "Magenta", "Yellow", "Black"]);
        let read = |k: usize| {
            let png = base64::engine::general_purpose::STANDARD.decode(r["plates"][k].as_str().unwrap()).unwrap();
            let d = png::Decoder::new(std::io::Cursor::new(png));
            let mut rd = d.read_info().unwrap();
            let mut buf = vec![0; rd.output_buffer_size().unwrap()];
            let info = rd.next_frame(&mut buf).unwrap();
            (info.width as usize, buf)
        };
        let (w, cyan) = read(0);
        let (_, yellow) = read(2);
        let (_, black) = read(3);
        let at = |p: &Vec<u8>, x: usize, y: usize| p[y * w + x];
        let h = cyan.len() / w;
        assert!(at(&cyan, w / 4, h / 2) < 40 && at(&cyan, 3 * w / 4, h / 2) > 215);
        // Overprinted: the yellow stays under the black.
        assert!(at(&yellow, 3 * w / 4, h * 3 / 4) < 40, "{}", at(&yellow, 3 * w / 4, h * 3 / 4));
        assert!(at(&black, 3 * w / 4, h * 3 / 4) < 40 && at(&black, 3 * w / 4, h / 4) > 215);
        let knocked = separations(&m, 0, &json!({ "scale": 0.25, "overprint": false })).unwrap();
        let png = base64::engine::general_purpose::STANDARD.decode(knocked["plates"][2].as_str().unwrap()).unwrap();
        let mut rd = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut buf = vec![0; rd.output_buffer_size().unwrap()];
        rd.next_frame(&mut buf).unwrap();
        assert!(buf[(h * 3 / 4) * w + 3 * w / 4] > 215, "knocked out");
        assert!(r["tac"].as_f64().unwrap() >= 199.0);
    }

    #[test]
    fn spot_inks_get_plates_of_their_own() {
        let mut m = one_page(b"/CS0 cs 1 scn 0 0 200 300 re f");
        let f = m.add(Dict::new().with("FunctionType", 2).with("Domain", nums(&[0.0, 1.0])).with("C0", nums(&[0.0; 4])).with("C1", nums(&[0.0, 0.8, 0.9, 0.0])).with("N", 1));
        let cs = Obj::Array(vec![name("Separation"), name("Gold"), name("DeviceCMYK"), Obj::Ref(f)]);
        let page = m.pages[0];
        m.dict_mut(page).unwrap().set("Resources", Dict::new().with("ColorSpace", Dict::new().with("CS0", cs)));
        let r = separations(&m, 0, &json!({ "scale": 0.2 })).unwrap();
        let inks = r["inks"].as_array().unwrap();
        assert_eq!(inks.len(), 5);
        assert_eq!(inks[4]["name"], json!("Gold"));
        assert!(inks[4]["coverage"].as_f64().unwrap() > 90.0 && inks[0]["coverage"].as_f64().unwrap() < 1.0, "{inks:?}");
    }

    #[test]
    fn transitions_and_articles_go_in_and_out() {
        let mut m = one_page(b"");
        set_transition(&mut m, &json!({ "style": "Wipe", "duration": 2, "direction": 90, "advance": 5 })).unwrap();
        let t = transitions(&m);
        assert_eq!(t[0]["style"], json!("Wipe"));
        assert_eq!(t[0]["advance"], json!(5.0));
        add_article(&mut m, &json!({ "title": "Story", "beads": [{ "page": 0, "rect": [10, 10, 80, 100] }, { "page": 0, "rect": [100, 10, 80, 100] }] })).unwrap();
        let a = articles(&m);
        assert_eq!(a[0]["title"], json!("Story"));
        assert_eq!(a[0]["beads"].as_array().unwrap().len(), 2);
        assert_eq!(a[0]["beads"][1]["rect"], json!([100.0, 10.0, 80.0, 100.0]));
    }

    #[test]
    fn header_footer_settings_are_read_back() {
        let mut m = one_page(b"");
        let op = json!({ "op": "headerFooter", "header": ["", "Report", ""], "footer": ["", "{n}", ""], "font": "serif", "bold": true, "size": 12, "side": 40, "pages": [0] });
        crate::edit::apply(&mut m, &op, &|_| Err("no".into())).unwrap();
        let v = header_footer_read(&m);
        assert_eq!(v["header"][1], json!("Report"));
        assert_eq!(v["font"], json!("serif"));
        assert_eq!(v["pages"], json!([0]));
        let c = String::from_utf8_lossy(&cstream::page_content(&m, m.pages[0]).unwrap()).into_owned();
        assert!(c.contains("(Report) Tj"), "{c}");
    }

    #[test]
    fn see_through_places_are_found() {
        let mut m = one_page(b"/G0 gs 1 0 0 rg 20 20 50 50 re f");
        let page = m.pages[0];
        m.dict_mut(page).unwrap().set("Resources", Dict::new().with("ExtGState", Dict::new().with("G0", Dict::new().with("ca", 0.5))));
        let r = transparency(&m, 0).unwrap();
        assert_eq!(r["rects"].as_array().unwrap().len(), 1);
        flatten_transparency(&mut m, &json!({ "dpi": 72 })).unwrap();
        assert_eq!(m.notes.last().unwrap()["pictures"], json!(1));
    }
}
