//! The colours of everything that is drawn, changed for a print file: to inks (X-1a), or screen colours given
//! their profile (X-3, X-4); and what makes things see-through taken out where the level has no room for it.

use super::{ink, Level};
use crate::cstream::{parse, serialize, Inst};
use crate::obj::{flate_stream, name, nums, Dict, Model, Obj, Stream};
use crate::pixels::{self, Pixels};
use crate::redact::{add_res, inline_image, res_entry};
use hayro::hayro_interpret::font::GlyphRun;
use hayro::hayro_interpret::{
    interpret_page, BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Function, Image, ImageDrawProps, InterpreterCache, Paint, RenderContent, SoftMask,
};
use hayro::hayro_syntax::object::{Object, ObjectIdentifier};
use hayro::hayro_syntax::Pdf;
use hayro::kurbo::{Affine, BezPath, Rect};
use std::collections::{HashMap, HashSet};

/// A colour space, as far as a print file tells them apart.
#[derive(Clone, Debug, PartialEq)]
pub(super) enum Space {
    Gray,
    Cmyk,
    /// The screen's colours, plain or with the usual profile.
    Rgb,
    /// Another one that is not inks: its colours are worked out by the renderer.
    Other(Obj),
    /// A named ink (or several), as it stands in the file.
    Spot(Obj),
    /// Patterns, with the space of those without colours of their own.
    Pattern(Option<Box<Space>>),
}

pub(super) fn space(m: &Model, o: &Obj) -> Space {
    let o = m.resolve(o);
    let word = |n: &[u8]| match n {
        b"DeviceGray" | b"G" | b"CalGray" => Some(Space::Gray),
        b"DeviceRGB" | b"RGB" | b"CalRGB" => Some(Space::Rgb),
        b"DeviceCMYK" | b"CMYK" | b"CalCMYK" => Some(Space::Cmyk),
        b"Pattern" => Some(Space::Pattern(None)),
        _ => None,
    };
    let a = match o {
        Obj::Name(n) => return word(n).unwrap_or(Space::Gray),
        Obj::Array(a) => a,
        _ => return Space::Gray,
    };
    let Some(Obj::Name(kind)) = a.first().map(|x| m.resolve(x)) else { return Space::Gray };
    match kind.as_slice() {
        b"ICCBased" => {
            let d = a.get(1).map(|x| m.resolve(x));
            match d.and_then(|d| d.as_dict()).and_then(|d| m.rnum(d.get("N"))).unwrap_or(3.0) as i32 {
                1 => Space::Gray,
                4 => Space::Cmyk,
                _ if d.and_then(crate::cstream::decoded).is_some_and(|p| usual(&p)) => Space::Rgb,
                _ => Space::Other(o.clone()),
            }
        }
        b"Separation" | b"DeviceN" => Space::Spot(o.clone()),
        b"Pattern" => Space::Pattern(a.get(1).map(|b| Box::new(space(m, b)))),
        b"CalRGB" | b"Lab" | b"Indexed" | b"I" => Space::Other(o.clone()),
        n => word(n).unwrap_or(Space::Gray),
    }
}

/// Whether a profile is that of the usual screen colours.
fn usual(p: &[u8]) -> bool {
    p.windows(4).any(|w| w == b"sRGB") || p.windows(7).any(|w| w == b"s\0R\0G\0B")
}

/// The base and the size of a table of colours.
pub(super) fn indexed<'a>(m: &'a Model, o: &'a Obj) -> Option<(&'a Obj, usize)> {
    let a = m.resolve(o).as_array()?;
    match m.resolve(a.first()?) {
        Obj::Name(n) if n == b"Indexed" || n == b"I" => Some((a.get(1)?, m.rnum(a.get(2)).unwrap_or(0.0).clamp(0.0, 255.0) as usize)),
        _ => None,
    }
}

/// The colours shapes are drawn with, one after the other.
struct Looks(Vec<[f32; 3]>);

impl<'a> Device<'a> for Looks {
    fn draw_path(&mut self, _: &BezPath, p: DrawProps<'a>, _: &DrawMode) {
        let c = match &p.paint {
            Paint::Color(c) => c.to_rgba().components(),
            Paint::Pattern(_) => [0.0; 4],
        };
        self.0.push([c[0], c[1], c[2]]);
    }
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_glyph_run(&mut self, _: &GlyphRun<'_, 'a>, _: DrawProps<'a>, _: &DrawMode) {}
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
}

/// What colours of a space look like on the screen: the renderer draws a patch with each.
fn looks(m: &Model, space: &Obj, list: &[Vec<f64>]) -> Vec<[f32; 3]> {
    let black = || list.iter().map(|_| [0.0; 3]).collect();
    if list.is_empty() {
        return Vec::new();
    }
    let mut one = crate::edit::empty_model();
    let cs = crate::edit::copy_value(&mut one, m, space);
    let mut c = String::from("/S cs\n");
    for v in list {
        v.iter().for_each(|v| c += &format!("{} ", crate::obj::fmt_num(*v)));
        c += "sc 0 0 9 9 re f\n";
    }
    let content = one.add(flate_stream(Dict::new(), c.as_bytes()));
    let res = Dict::new().with("ColorSpace", Dict::new().with("S", cs));
    let page = one.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 9.0, 9.0])).with("Resources", res).with("Contents", Obj::Ref(content)));
    one.pages.push(page);
    one.sync_pages();
    let Ok(pdf) = Pdf::new(one.write()) else { return black() };
    let Some(p) = pdf.pages().first() else { return black() };
    let cache = InterpreterCache::new();
    let mut ctx = Context::new(Affine::IDENTITY, Rect::new(-9.0, -9.0, 99.0, 99.0), &cache, p.xref(), crate::substitute::settings(RenderContent::PAGE));
    let mut dev = Looks(Vec::new());
    interpret_page(p, &mut ctx, &mut dev);
    if dev.0.len() == list.len() { dev.0 } else { black() }
}

/// Values of a function (or of several, one for each colour) at the places given.
pub(super) fn values(m: &Model, f: &Obj, at: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let list: Vec<Obj> = match m.resolve(f) {
        Obj::Array(a) => a.clone(),
        _ => vec![f.clone()],
    };
    let mut one = crate::edit::empty_model();
    let ids: Vec<u32> = list
        .iter()
        .map(|f| match crate::edit::copy_value(&mut one, m, f) {
            Obj::Ref(r) => r,
            o => one.add(o),
        })
        .collect();
    // A page that keeps them in the file.
    let keep = Obj::Array(ids.iter().map(|i| Obj::Ref(*i)).collect());
    let page = one.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 9.0, 9.0])).with("Keep", keep));
    one.pages.push(page);
    one.sync_pages();
    let pdf = Pdf::new(one.write()).ok()?;
    let fs = ids.iter().map(|i| Function::new(&pdf.xref().get::<Object<'_>>(ObjectIdentifier::new(*i, 0))?)).collect::<Option<Vec<_>>>()?;
    at.iter()
        .map(|x| {
            let x: Vec<f32> = x.iter().map(|v| *v as f32).collect();
            let mut out = Vec::new();
            for f in &fs {
                let mut y = vec![0f32; f.num_outputs()];
                f.eval(&x, &mut y)?;
                out.extend(y.into_iter().map(f64::from));
            }
            Some(out)
        })
        .collect()
}

/// Colours as the samples of a function: in inks, or (`plain`) in black alone when none of them has a colour.
fn samples(looks: &[[f32; 3]], plain: bool) -> (Vec<u8>, usize) {
    if plain && looks.iter().all(|c| ink::solid(*c).is_err()) {
        return (looks.iter().map(|c| (c[0] * 255.0).round() as u8).collect(), 1);
    }
    (looks.iter().flat_map(|c| ink::cmyk(*c).map(|v| (v * 255.0).round() as u8)).collect(), 4)
}

fn sampled(domain: &[f64], size: &[usize], n: usize, data: &[u8]) -> Stream {
    let range: Vec<f64> = (0..n).flat_map(|_| [0.0, 1.0]).collect();
    let d = Dict::new()
        .with("FunctionType", 0)
        .with("Domain", nums(domain))
        .with("Range", nums(&range))
        .with("Size", Obj::Array(size.iter().map(|s| Obj::Int(*s as i64)).collect()))
        .with("BitsPerSample", 8);
    flate_stream(d, data)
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

/// A mask that hides or shows but never half, as a stencil.
pub(super) fn hard_mask(m: &Model, mask: u32) -> Option<Pixels> {
    let p = pixels::decode(m, mask, None).filter(|p| p.gray && !p.stencil && p.data.iter().all(|v| *v == 0 || *v == 255))?;
    Some(Pixels { w: p.w, h: p.h, alpha: Some(p.data), data: Vec::new(), gray: true, stencil: true })
}

pub(super) struct Painter<'a> {
    pub m: &'a mut Model,
    level: Level,
    /// The profile of the screen's colours, as a colour space (X-3, X-4).
    srgb: Obj,
    done: HashSet<u32>,
    spots: HashMap<String, Obj>,
    known: HashMap<(String, Vec<u64>), [f32; 3]>,
}

/// The spaces (fill, line) in force at an instruction.
type Seen = Vec<([Space; 2], usize)>;

impl<'a> Painter<'a> {
    pub fn new(m: &'a mut Model, level: Level, srgb: Option<Obj>) -> Painter<'a> {
        Painter { m, level, srgb: srgb.unwrap_or(Obj::Null), done: HashSet::new(), spots: HashMap::new(), known: HashMap::new() }
    }

    fn inks(&self) -> bool {
        self.level == Level::X1a
    }

    fn flat(&self) -> bool {
        self.level != Level::X4
    }

    pub fn page(&mut self, page: u32) -> Result<(), String> {
        let data = crate::cstream::page_content(self.m, page)?;
        let mut res = self.m.dict(page).and_then(|d| d.get("Resources")).and_then(|o| self.m.rdict(o)).cloned().unwrap_or_default();
        if let Some(new) = self.stream(&data, &mut res) {
            crate::cstream::set_page_content(self.m, page, &new);
        }
        let group = self.group(self.m.dict(page).and_then(|d| d.get("Group")).cloned());
        if let Some(d) = self.m.dict_mut(page) {
            d.set("Resources", res);
            match group {
                Some(g) => d.set("Group", g),
                None => {
                    d.remove("Group");
                }
            }
        }
        Ok(())
    }

    /// What is left of the entry that makes a drawing one see-through thing.
    fn group(&self, g: Option<Obj>) -> Option<Obj> {
        let mut g = self.m.rdict(&g?)?.clone();
        if self.flat() {
            return None;
        }
        if g.get("CS").is_some_and(|c| space(self.m, c) == Space::Rgb) {
            g.set("CS", self.srgb.clone());
        }
        Some(Obj::Dict(g))
    }

    /// The instructions with their colours changed (`None`: nothing to change); the resources in step.
    fn stream(&mut self, data: &[u8], res: &mut Dict) -> Option<Vec<u8>> {
        let insts = parse(data);
        let mut changed: Option<Vec<Inst>> = None;
        if self.inks() {
            let sets = self.follow(&insts, res);
            self.learn(&insts, &sets);
            changed = Some(self.recolour(insts, &sets, res));
        } else if insts.iter().any(|i| i.raw.as_ref().is_some_and(|r| r.windows(4).any(|w| w == b"/LZW"))) {
            changed = Some(insts.into_iter().map(|i| self.unpacked(i, res)).collect());
        }
        self.resources(res);
        changed.map(|i| serialize(&i))
    }

    fn named(&self, res: &Dict, n: &[u8]) -> Space {
        if let b"DeviceGray" | b"DeviceRGB" | b"DeviceCMYK" | b"Pattern" = n {
            return space(self.m, &Obj::Name(n.to_vec()));
        }
        res_entry(self.m, res, "ColorSpace", n).map_or(Space::Gray, |o| space(self.m, &o))
    }

    fn follow(&self, insts: &[Inst], res: &Dict) -> Seen {
        let mut st = vec![[Space::Gray, Space::Gray]];
        let mut out = Vec::new();
        for (k, i) in insts.iter().enumerate() {
            let top = st.len() - 1;
            let line = usize::from(i.op.starts_with(|c: char| c.is_ascii_uppercase()));
            match i.op.as_str() {
                "q" => {
                    let s = st[top].clone();
                    st.push(s);
                    continue;
                }
                "Q" => {
                    if top > 0 {
                        st.pop();
                    }
                    continue;
                }
                "g" | "G" => st[top][line] = Space::Gray,
                "rg" | "RG" => st[top][line] = Space::Rgb,
                "k" | "K" => st[top][line] = Space::Cmyk,
                "cs" | "CS" => {
                    if let Some(Obj::Name(n)) = i.args.first() {
                        st[top][line] = self.named(res, n);
                    }
                }
                "sc" | "SC" | "scn" | "SCN" => {}
                _ => continue,
            }
            out.push((st[top].clone(), k));
        }
        out
    }

    /// Works out the colours of spaces only the renderer knows, all at once.
    fn learn(&mut self, insts: &[Inst], sets: &Seen) {
        let mut ask: Vec<(Obj, Vec<Vec<f64>>)> = Vec::new();
        for (sp, k) in sets {
            let i = &insts[*k];
            if !i.op.to_ascii_lowercase().starts_with("sc") {
                continue;
            }
            let sp = &sp[usize::from(i.op.starts_with('S'))];
            let sp = if let Space::Pattern(Some(b)) = sp { b } else { sp };
            let Space::Other(o) = sp else { continue };
            let v: Vec<f64> = i.args.iter().filter_map(|a| a.as_f64()).collect();
            if v.is_empty() || self.known.contains_key(&Self::key(o, &v)) {
                continue;
            }
            match ask.iter_mut().find(|a| a.0 == *o) {
                Some(a) if !a.1.contains(&v) => a.1.push(v),
                Some(_) => {}
                None => ask.push((o.clone(), vec![v])),
            }
        }
        for (o, list) in ask {
            for (v, c) in list.iter().zip(looks(self.m, &o, &list)) {
                self.known.insert(Self::key(&o, v), c);
            }
        }
    }

    fn key(o: &Obj, v: &[f64]) -> (String, Vec<u64>) {
        (format!("{o:?}"), v.iter().map(|v| v.to_bits()).collect())
    }

    /// A colour of a space in inks: one number (grey) or four.
    fn mixed(&self, sp: &Space, v: &[f64]) -> Vec<f64> {
        let rgb = |c: [f32; 3]| match ink::solid(c) {
            Err(g) => vec![f64::from(g)],
            Ok(k) => k.iter().map(|v| f64::from(*v)).collect(),
        };
        let at = |i: usize| v.get(i).copied().unwrap_or(0.0);
        match (sp, v.len()) {
            (Space::Other(o), _) => rgb(self.known.get(&Self::key(o, v)).copied().unwrap_or([0.0; 3])),
            (Space::Cmyk, _) | (Space::Gray, 4) => (0..4).map(|i| at(i).clamp(0.0, 1.0)).collect(),
            (Space::Rgb, _) | (Space::Gray, 3) => rgb([at(0) as f32, at(1) as f32, at(2) as f32]),
            _ => vec![at(0).clamp(0.0, 1.0)],
        }
    }

    fn recolour(&mut self, insts: Vec<Inst>, sets: &Seen, res: &mut Dict) -> Vec<Inst> {
        let mut out = Vec::with_capacity(insts.len());
        let mut sets = sets.iter().peekable();
        let put = |v: Vec<f64>, line: bool| {
            let op = match (v.len(), line) {
                (1, false) => "g",
                (1, true) => "G",
                (_, false) => "k",
                (_, true) => "K",
            };
            Inst { args: v.into_iter().map(|v| Obj::Real((v * 1e4).round() / 1e4)).collect(), op: op.into(), raw: None }
        };
        for (k, i) in insts.into_iter().enumerate() {
            let line = i.op.starts_with(|c: char| c.is_ascii_uppercase());
            let sp = sets.next_if(|s| s.1 == k).map(|s| &s.0[usize::from(line)]);
            let v = || i.args.iter().filter_map(|a| a.as_f64()).collect::<Vec<f64>>();
            match (i.op.as_str(), sp) {
                ("rg" | "RG", _) => out.push(put(self.mixed(&Space::Rgb, &v()), line)),
                ("cs" | "CS", Some(Space::Gray | Space::Rgb | Space::Other(_))) => out.push(put(vec![0.0], line)),
                ("cs" | "CS", Some(Space::Cmyk)) => out.push(put(vec![0.0, 0.0, 0.0, 1.0], line)),
                ("sc" | "SC" | "scn" | "SCN", Some(sp)) => match sp {
                    Space::Spot(_) | Space::Pattern(None) => out.push(i),
                    Space::Pattern(Some(b)) => {
                        let v = v();
                        let mut args = i.args.clone();
                        if let (Some(n), false, false) = (i.args.last(), v.is_empty(), matches!(**b, Space::Spot(_))) {
                            let c = match self.mixed(b, &v)[..] {
                                [g] => vec![0.0, 0.0, 0.0, 1.0 - g],
                                ref c => c.to_vec(),
                            };
                            args = c.into_iter().map(Obj::Real).chain([n.clone()]).collect();
                        }
                        out.push(Inst { args, op: i.op.clone(), raw: None });
                    }
                    _ => out.push(put(self.mixed(sp, &v()), line)),
                },
                ("BI", _) => out.push(self.unpacked(i, res)),
                _ => out.push(i),
            }
        }
        out
    }

    /// A picture written between the instructions: when it must change it becomes an object.
    fn unpacked(&mut self, i: Inst, res: &mut Dict) -> Inst {
        let Some(raw) = i.raw.as_ref() else { return i };
        let Some(s) = inline_image(self.m, raw, res) else { return i };
        let lzw = raw.windows(4).any(|w| w == b"/LZW");
        let stays = matches!(s.dict.get("ImageMask"), Some(Obj::Bool(true))) || !self.inks() || s.dict.get("ColorSpace").is_none_or(|c| matches!(space(self.m, c), Space::Gray | Space::Cmyk));
        if stays && !lzw {
            return i;
        }
        let id = self.m.add(s);
        let nm = add_res(self.m, res, "XObject", "OmniIm", Obj::Ref(id));
        Inst { args: vec![Obj::Name(nm)], op: "Do".into(), raw: None }
    }

    /// Everything the resources name: each thing once, where it stands.
    fn resources(&mut self, res: &mut Dict) {
        for cat in ["ColorSpace", "ExtGState", "XObject", "Shading", "Pattern", "Font"] {
            let Some(mut sub) = res.get(cat).and_then(|o| self.m.rdict(o)).cloned() else { continue };
            if cat == "ColorSpace" && self.inks() {
                sub.0.retain(|(k, _)| !k.starts_with(b"Default"));
            }
            for (_, v) in &mut sub.0 {
                match cat {
                    "ColorSpace" => *v = self.space_entry(v),
                    "ExtGState" => *v = self.state(v),
                    "Shading" => *v = self.in_place(v, Self::shading),
                    "Pattern" => *v = self.pattern(v),
                    "XObject" => v.as_ref_id().into_iter().for_each(|id| self.drawing(id, res)),
                    _ => self.glyphs(v, res),
                }
            }
            res.set(cat, sub);
        }
        if !self.inks() {
            // Plain screen colours get their profile here.
            let mut sub = res.get("ColorSpace").and_then(|o| self.m.rdict(o)).cloned().unwrap_or_default();
            if !sub.contains("DefaultRGB") {
                sub.set("DefaultRGB", self.srgb.clone());
                res.set("ColorSpace", sub);
            }
        }
    }

    /// Changes an object where it stands (once), or a value written out here.
    fn in_place(&mut self, v: &Obj, f: fn(&mut Self, Obj) -> Obj) -> Obj {
        let Some(id) = v.as_ref_id() else { return f(self, v.clone()) };
        if self.done.insert(id) {
            let o = self.m.resolve(v).clone();
            let new = f(self, o);
            self.m.objs.insert(id, new);
        }
        v.clone()
    }

    /// A colour space as it may stand in the file; those that are not inks are no longer asked for (X-1a).
    fn space_entry(&mut self, v: &Obj) -> Obj {
        let inks = self.inks();
        match space(self.m, v) {
            Space::Spot(o) => self.spot(&o),
            Space::Gray if inks => name("DeviceGray"),
            Space::Cmyk if inks => name("DeviceCMYK"),
            Space::Rgb if inks => name("DeviceCMYK"),
            Space::Rgb if matches!(self.m.resolve(v), Obj::Name(_)) => self.srgb.clone(),
            Space::Pattern(Some(b)) => {
                let base = match *b {
                    Space::Spot(o) => self.spot(&o),
                    _ if inks => name("DeviceCMYK"),
                    Space::Rgb => self.srgb.clone(),
                    _ => return v.clone(),
                };
                Obj::Array(vec![name("Pattern"), base])
            }
            Space::Other(o) if indexed(self.m, &o).is_some() => self.table(&o),
            Space::Other(_) if inks => name("DeviceCMYK"),
            _ => v.clone(),
        }
    }

    /// A table of colours with inks in it (or with the profile of its screen colours).
    fn table(&mut self, o: &Obj) -> Obj {
        let Some((base, n)) = indexed(self.m, o) else { return o.clone() };
        let base = base.clone();
        let mut a = self.m.resolve(o).as_array().cloned().unwrap_or_default();
        a[0] = name("Indexed");
        if self.inks() && matches!(space(self.m, &base), Space::Rgb | Space::Other(_)) {
            let list: Vec<Vec<f64>> = (0..=n).map(|i| vec![i as f64]).collect();
            let data: Vec<u8> = looks(self.m, o, &list)
                .into_iter()
                .flat_map(|c| match ink::solid(c) {
                    Err(g) => [0, 0, 0, 255 - (g * 255.0).round() as u8],
                    Ok(k) => k.map(|v| (v * 255.0).round() as u8),
                })
                .collect();
            let t = self.m.add(flate_stream(Dict::new(), &data));
            (a[1], a[3]) = (name("DeviceCMYK"), Obj::Ref(t));
        } else {
            a[1] = self.space_entry(&base);
        }
        Obj::Array(a)
    }

    /// A named ink stays one; how it looks without that ink is told in process inks.
    fn spot(&mut self, o: &Obj) -> Obj {
        let key = format!("{o:?}");
        if let Some(s) = self.spots.get(&key) {
            return s.clone();
        }
        let mut a = self.m.resolve(o).as_array().cloned().unwrap_or_default();
        a.truncate(4);
        if a.len() == 4 {
            let alt = a[2].clone();
            if self.inks() && matches!(space(self.m, &alt), Space::Rgb | Space::Other(_)) {
                let n = self.m.resolve(&a[1]).as_array().map_or(1, |l| l.len()).clamp(1, 8);
                let per = [0, 256, 33, 13, 7, 5, 4, 3, 3][n];
                let domain: Vec<f64> = (0..n).flat_map(|_| [0.0, 1.0]).collect();
                let (data, _) = samples(&looks(self.m, o, &grid(&domain, per)), false);
                let f = self.m.add(sampled(&domain, &vec![per; n], 4, &data));
                (a[2], a[3]) = (name("DeviceCMYK"), Obj::Ref(f));
            } else {
                a[2] = self.space_entry(&alt);
            }
        }
        let id = self.m.add(Obj::Array(a));
        self.spots.insert(key, Obj::Ref(id));
        Obj::Ref(id)
    }

    fn state(&mut self, v: &Obj) -> Obj {
        self.in_place(v, |p, o| {
            let Obj::Dict(mut d) = o else { return o };
            for k in ["TR", "TR2", "HTP", "HTO", "HT"] {
                d.remove(k);
            }
            if p.flat() {
                for k in ["ca", "CA", "BM", "SMask", "AIS"] {
                    d.remove(k);
                }
            } else if let Some(Obj::Ref(g)) = d.get("SMask").and_then(|s| p.m.rdict(s)).and_then(|s| s.get("G")).cloned() {
                p.drawing(g, &Dict::new());
            }
            if let Some(f) = p.m.rarray(d.get("Font")).and_then(|a| a.first()).cloned() {
                p.glyphs(&f, &Dict::new());
            }
            Obj::Dict(d)
        })
    }

    fn drawing(&mut self, id: u32, parent: &Dict) {
        if !self.done.insert(id) {
            return;
        }
        let Some(Obj::Stream(s)) = self.m.get(id).cloned() else { return };
        if s.dict.is_type("Subtype", "Image") {
            self.picture(id, s);
        } else if s.dict.is_type("Subtype", "Form") {
            self.form(id, s, parent);
        }
    }

    /// A stream of instructions with resources of its own (or those of where it is drawn).
    fn form(&mut self, id: u32, s: Stream, parent: &Dict) {
        let mut res = s.dict.get("Resources").and_then(|o| self.m.rdict(o)).unwrap_or(parent).clone();
        let Some(data) = crate::filters::decode(self.m, &s) else { return };
        let new = self.stream(&data, &mut res).unwrap_or(data);
        let mut d = s.dict;
        for k in ["Filter", "DecodeParms", "Length", "OPI", "PS", "Subtype2"] {
            d.remove(k);
        }
        let group = d.get("Group").cloned();
        d.remove("Group");
        if let Some(g) = self.group(group) {
            d.set("Group", g);
        }
        d.set("Resources", res);
        self.m.objs.insert(id, Obj::Stream(flate_stream(d, &new)));
    }

    /// The letters of a font that draws them with instructions.
    fn glyphs(&mut self, v: &Obj, parent: &Dict) {
        let Some(f) = self.m.rdict(v).filter(|f| f.is_type("Subtype", "Type3")).cloned() else { return };
        if v.as_ref_id().is_some_and(|id| !self.done.insert(id)) {
            return;
        }
        let mut res = f.get("Resources").and_then(|o| self.m.rdict(o)).unwrap_or(parent).clone();
        let list: Vec<u32> = f.get("CharProcs").and_then(|o| self.m.rdict(o)).map(|d| d.0.iter().filter_map(|x| x.1.as_ref_id()).collect()).unwrap_or_default();
        for id in list {
            if !self.done.insert(id) {
                continue;
            }
            let Some(Obj::Stream(s)) = self.m.get(id).cloned() else { continue };
            let Some(data) = crate::filters::decode(self.m, &s) else { continue };
            if let Some(new) = self.stream(&data, &mut res) {
                self.m.objs.insert(id, Obj::Stream(flate_stream(Dict::new(), &new)));
            }
        }
        if let Some(d) = v.as_ref_id().and_then(|id| self.m.dict_mut(id)) {
            d.set("Resources", res);
        }
    }

    fn pattern(&mut self, v: &Obj) -> Obj {
        if let (Some(id), Obj::Stream(s)) = (v.as_ref_id(), self.m.resolve(v)) {
            let s = s.clone();
            if self.done.insert(id) {
                self.form(id, s, &Dict::new());
            }
            return v.clone();
        }
        self.in_place(v, |p, o| {
            let Obj::Dict(mut d) = o else { return o };
            if let Some(s) = d.get("Shading").cloned() {
                d.set("Shading", p.in_place(&s, Self::shading));
            }
            if let Some(g) = d.get("ExtGState").cloned() {
                d.set("ExtGState", p.state(&g));
            }
            Obj::Dict(d)
        })
    }

    /// A colour blend. One whose corners have screen colours of their own is grey here: a picture of the place
    /// lies over it (see [`super::flat`]).
    fn shading(&mut self, mut o: Obj) -> Obj {
        let Some(d) = o.as_dict().cloned() else { return o };
        let cs = d.get("ColorSpace").cloned().unwrap_or_else(|| name("DeviceGray"));
        if !self.inks() || !matches!(space(self.m, &cs), Space::Rgb | Space::Other(_)) {
            let cs = self.space_entry(&cs);
            if let Some(d) = o.as_dict_mut() {
                d.set("ColorSpace", cs);
            }
            return o;
        }
        let m: &Model = self.m;
        let kind = m.rnum(d.get("ShadingType")).unwrap_or(0.0) as i32;
        let list = |k: &str| m.rarray(d.get(k)).map(|a| a.iter().map(|x| m.resolve(x).as_f64().unwrap_or(0.0)).collect::<Vec<f64>>());
        let domain = match kind {
            1 => list("Domain").filter(|d| d.len() == 4).unwrap_or(vec![0.0, 1.0, 0.0, 1.0]),
            2 | 3 => list("Domain").filter(|d| d.len() == 2).unwrap_or(vec![0.0, 1.0]),
            _ => list("Decode").filter(|d| d.len() >= 6).map_or(vec![0.0, 1.0], |d| d[4..6].to_vec()),
        };
        let per = if kind == 1 { 48 } else { 256 };
        let Some(told) = d.get("Function").and_then(|f| values(m, f, &grid(&domain, per))).map(|v| looks(m, &cs, &v)) else {
            let even = Dict::new().with("FunctionType", 2).with("Domain", nums(&[0.0, 1.0])).with("C0", nums(&[0.5])).with("C1", nums(&[0.5])).with("N", 1);
            let on = Obj::Array(vec![Obj::Bool(true), Obj::Bool(true)]);
            return Obj::Dict(Dict::new().with("ShadingType", 2).with("ColorSpace", name("DeviceGray")).with("Coords", nums(&[0.0, 0.0, 1.0, 0.0])).with("Function", even).with("Extend", on));
        };
        let (data, n) = samples(&told, true);
        let back = list("Background").and_then(|b| looks(m, &cs, &[b]).first().copied());
        let f = self.m.add(sampled(&domain, &vec![per; domain.len() / 2], n, &data));
        if let Some(d) = o.as_dict_mut() {
            d.set("Function", Obj::Ref(f));
            d.set("ColorSpace", name(if n == 1 { "DeviceGray" } else { "DeviceCMYK" }));
            if let Some(b) = back {
                d.set("Background", if n == 1 { nums(&[f64::from(b[0])]) } else { nums(&ink::cmyk(b).map(f64::from)) });
            }
        }
        o
    }

    fn picture(&mut self, id: u32, s: Stream) {
        let mut d = s.dict.clone();
        for k in ["Alternates", "OPI", "Interpolate", "Metadata"] {
            d.remove(k);
        }
        let stencil = matches!(d.get("ImageMask"), Some(Obj::Bool(true)));
        let last = match d.get("Filter").map(|f| self.m.resolve(f)) {
            Some(Obj::Name(n)) => n.clone(),
            Some(Obj::Array(a)) => a.last().and_then(|x| if let Obj::Name(n) = self.m.resolve(x) { Some(n.clone()) } else { None }).unwrap_or_default(),
            _ => Vec::new(),
        };
        let wavelet = last == b"JPXDecode";
        let deep = self.m.rnum(d.get("BitsPerComponent")).unwrap_or(8.0) > 8.0;
        let cs = d.get("ColorSpace").cloned();
        let sp = cs.as_ref().map(|c| space(self.m, c));
        // What is see-through in parts stays only where the level knows it.
        let mut mask = None;
        if let Some(g) = d.get("SMask").and_then(|o| o.as_ref_id()) {
            if self.flat() {
                mask = hard_mask(self.m, g);
            } else {
                self.drawing(g, &Dict::new());
            }
        }
        if self.flat() {
            d.remove("SMask");
            d.remove("SMaskInData");
        }
        let table = matches!(&sp, Some(Space::Other(o)) if indexed(self.m, o).is_some());
        let foreign = matches!(sp, Some(Space::Rgb)) || matches!(sp, Some(Space::Other(_))) && !table || sp.is_none();
        let again = !stencil && (self.flat() && (wavelet || deep) || self.inks() && foreign);
        if again {
            // The picture without its soft mask, as the renderer reads it.
            self.m.objs.insert(id, Obj::Stream(Stream { dict: d.clone(), data: s.data.clone() }));
            if let Some(p) = pixels::decode(self.m, id, None).filter(|p| !p.stencil) {
                // A colour that stands for "nothing here" becomes a mask.
                if mask.is_none() && matches!(d.get("Mask").map(|o| self.m.resolve(o)), Some(Obj::Array(_))) {
                    mask = p.alpha.clone().map(|a| Pixels { w: p.w, h: p.h, data: Vec::new(), gray: true, alpha: Some(a), stencil: true });
                }
                let keep = d.get("Mask").filter(|o| matches!(self.m.resolve(o), Obj::Stream(_))).cloned();
                let srgb = (!self.inks()).then(|| self.srgb.clone());
                let new = pack(&p, last == b"DCTDecode" || wavelet, false, srgb.as_ref());
                d = new.dict.clone();
                if let Some(k) = keep {
                    d.set("Mask", k);
                }
                self.m.objs.insert(id, Obj::Stream(new));
            }
        } else if let (Some(c), false) = (&cs, stencil) {
            let c = self.space_entry(c);
            d.set("ColorSpace", c);
        }
        if let Some(p) = mask {
            let s = pixels::encode(self.m, &p);
            let s = self.m.add(s);
            d.set("Mask", Obj::Ref(s));
        }
        if let Some(Obj::Stream(s)) = self.m.objs.get_mut(&id) {
            s.dict = d;
        }
    }
}

/// Pixels as a picture in the colours of the level. `photo`: packed with a little loss; `drawn`: with letters
/// and lines in it, so greys are black alone. `srgb`: the profile of its colours; without one they become inks.
pub(super) fn pack(p: &Pixels, photo: bool, drawn: bool, srgb: Option<&Obj>) -> Stream {
    let grey = p.gray || p.data.chunks_exact(3).all(|c| c[0] == c[1] && c[1] == c[2]);
    let (data, n) = match (grey, srgb) {
        (true, _) => (if p.gray { p.data.clone() } else { p.data.iter().step_by(3).copied().collect() }, 1),
        (false, None) => (ink::pixels(&p.data, drawn), 4),
        (false, Some(_)) => (p.data.clone(), 3),
    };
    let (space, kind) = match n {
        1 => (name("DeviceGray"), jpeg_encoder::ColorType::Luma),
        4 => (name("DeviceCMYK"), jpeg_encoder::ColorType::Cmyk),
        _ => (srgb.cloned().unwrap_or(Obj::Null), jpeg_encoder::ColorType::Rgb),
    };
    let base = Dict::new().with("Type", name("XObject")).with("Subtype", name("Image")).with("Width", p.w).with("Height", p.h).with("BitsPerComponent", 8).with("ColorSpace", space);
    if photo && p.w < 65000 && p.h < 65000 {
        let mut out = Vec::new();
        if jpeg_encoder::Encoder::new(&mut out, 92).encode(&data, p.w as u16, p.h as u16, kind).is_ok() {
            let mut d = base.with("Filter", name("DCTDecode"));
            if n == 4 {
                // Written the other way round, as these files are.
                d.set("Decode", nums(&[1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0]));
            }
            return Stream { dict: d, data: out.into() };
        }
    }
    flate_stream(base, &data)
}
