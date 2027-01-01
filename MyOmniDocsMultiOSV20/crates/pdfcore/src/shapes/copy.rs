//! Drawings taken along: the ones picked as a small PDF of their own (one page, as large as they are), with a
//! vector picture and a bitmap of them for other programs; and such a page put on a page as a drawing.

use super::*;
use crate::edit::{copy_object, f64_arg, usize_arg};
use crate::obj::Stream;
use base64::Engine as _;
use hayro::hayro_interpret::font::GlyphRun;
use hayro::hayro_interpret::util::TransformExt;
use hayro::hayro_interpret::{
    interpret_page, BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, FillRule, Image, ImageDrawProps, InterpreterCache, Paint, RenderContent, SoftMask, StrokeProps,
};
use hayro::hayro_syntax::Pdf;
use hayro::kurbo::{Affine, BezPath, Cap, Join, Rect};
use std::collections::HashSet;
use std::fmt::Write as _;

/// Settings of text alone: without the text they are for nothing.
const TEXT: [&str; 7] = ["Tc", "Tw", "Tz", "TL", "Tf", "Tr", "Ts"];

/// The stream with only the drawings `keys` left in it (they share their first `depth` numbers); what they stand
/// in (moves, clipping, colours) stays.
fn only(m: &mut Model, insts: &[Inst], res: &Dict, keys: &[Key], depth: usize) -> Result<(Vec<Inst>, Dict), String> {
    let here: HashSet<usize> = keys.iter().filter(|k| k.len() == depth + 1).map(|k| k[depth]).collect();
    let mut deeper: HashMap<usize, Vec<Key>> = HashMap::new();
    for k in keys.iter().filter(|k| k.len() > depth + 1) {
        deeper.entry(k[depth]).or_default().push(k.clone());
    }
    let mut own = res.clone();
    let mut out: Vec<Inst> = Vec::new();
    let mut path: Vec<Inst> = Vec::new();
    let mut clips = false;
    // Where each open state began, and where the last thing drawn ends.
    let mut open: Vec<usize> = Vec::new();
    let mut end = 0;
    for (k, i) in insts.iter().enumerate() {
        let o = i.op.as_str();
        if is_path(o) || matches!(o, "W" | "W*") {
            clips |= !is_path(o);
            path.push(i.clone());
        } else if paints(o).is_some() {
            let path = std::mem::take(&mut path);
            let clips = std::mem::take(&mut clips);
            if here.contains(&k) {
                out.extend(path);
                out.push(i.clone());
                end = out.len();
            } else if clips {
                out.extend(path);
                out.push(op("n", vec![]));
            }
        } else if o == "sh" && here.contains(&k) {
            out.push(i.clone());
            end = out.len();
        } else if let Some(inner) = deeper.get(&k) {
            let cannot = "the drawing cannot be copied";
            let (id, d) = form_of(m, res, i).ok_or(cannot)?;
            let mut d = d.clone();
            let Some(Obj::Stream(f)) = m.get(id).cloned() else { return Err(cannot.into()) };
            let data = crate::filters::decode(m, &f).ok_or(cannot)?;
            let inside = d.get("Resources").and_then(|o| m.rdict(o)).cloned().unwrap_or_else(|| res.clone());
            let (body, inside) = only(m, &parse(&data), &inside, inner, depth + 1)?;
            for x in ["Length", "Filter", "DecodeParms", "StructParent", "StructParents", "OC"] {
                d.remove(x);
            }
            d.set("Resources", inside);
            let copy = m.add(flate_stream(d, &serialize(&body)));
            let nm = add_res(m, &mut own, "XObject", "OmniFm", Obj::Ref(copy));
            out.push(op("Do", vec![Obj::Name(nm)]));
            end = out.len();
        } else if o == "q" {
            open.push(out.len());
            out.push(i.clone());
        } else if o == "Q" {
            let Some(from) = open.pop() else { continue };
            if end <= from {
                out.truncate(from);
            } else {
                out.push(i.clone());
                end = out.len();
            }
        } else if setting(o).is_some() && !TEXT.contains(&o) {
            out.push(i.clone());
        }
    }
    out.truncate(end);
    open.retain(|from| *from < end);
    out.extend(open.iter().map(|_| op("Q", vec![])));
    own = used(m, &own, &out);
    Ok((out, own))
}

/// The resources the instructions ask for, and nothing else.
fn used(m: &Model, res: &Dict, insts: &[Inst]) -> Dict {
    let mut want: HashSet<(&str, Vec<u8>)> = ["DefaultGray", "DefaultRGB", "DefaultCMYK"].map(|n| ("ColorSpace", n.as_bytes().to_vec())).into();
    for i in insts {
        let cat = match i.op.as_str() {
            "gs" => "ExtGState",
            "cs" | "CS" => "ColorSpace",
            "scn" | "SCN" => "Pattern",
            "sh" => "Shading",
            "Do" => "XObject",
            _ => continue,
        };
        if let Some(Obj::Name(n)) = i.args.last() {
            want.insert((cat, n.clone()));
        }
    }
    let mut out = Dict::new();
    for cat in ["ExtGState", "ColorSpace", "Pattern", "Shading", "XObject"] {
        let Some(d) = res.get(cat).and_then(|o| m.rdict(o)) else { continue };
        let left = Dict(d.0.iter().filter(|(k, _)| want.contains(&(cat, k.clone()))).cloned().collect());
        if !left.0.is_empty() {
            out.set(cat, left);
        }
    }
    out
}

/// `pdf.copyShapes { id, page, keys, pictures? }`: the drawings as a PDF of one page, `{ data, rect, count }`
/// (`rect`: where they stand on the page now, as it is seen), with `pictures` also as `svg` and `png`.
pub fn copy(m: &Model, v: &Value) -> Result<Value, String> {
    let page = *m.pages.get(usize_arg(v, "page")?).ok_or("page out of range")?;
    let keys = keys_of(v)?;
    let (insts, shapes) = scan(m, page, false, false)?;
    let view = View::of(m, page);
    let mut all: Option<Box4> = None;
    for k in &keys {
        let s = shapes.iter().find(|s| s.key == *k).ok_or_else(|| format!("no drawing {} on the page", written(k)))?;
        let Some(b) = s.bounds() else { continue };
        all = Some(all.map_or(b, |a| [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]));
    }
    // Some room for pointed corners and soft edges.
    let b = all.ok_or("nothing to copy")?;
    let b = [b[0] - 1.0, b[1] - 1.0, b[2] + 1.0, b[3] + 1.0];
    let r = view.rect_to_view(b);
    let mut c = m.clone();
    let (body, res) = only(&mut c, &insts, &resources(m, page), &keys, 0)?;
    // From the page's space to that of the small page: upright as it is seen, its corner at the origin.
    let up = invert(view.up_matrix()).ok_or("page out of range")?;
    let to = mul(up, [1.0, 0.0, 0.0, 1.0, -r[0], -(view.size().1 - r[1] - r[3])]);
    let form = Dict::new().with("Type", name("XObject")).with("Subtype", name("Form")).with("BBox", nums(&b)).with("Matrix", nums(&to)).with("Resources", res);
    let form = c.add(flate_stream(form, &serialize(&body)));
    let mut d = crate::edit::empty_model();
    let form = copy_object(&mut d, &c, form);
    let res = Dict::new().with("XObject", Dict::new().with("Fm1", Obj::Ref(form)));
    let content = d.add(Stream { dict: Dict::new(), data: b"/Fm1 Do\n".to_vec().into() });
    let root = d.pages_root;
    let p = d.add(Dict::new().with("Type", name("Page")).with("Parent", Obj::Ref(root)).with("MediaBox", nums(&[0.0, 0.0, r[2], r[3]])).with("Resources", res).with("Contents", Obj::Ref(content)));
    d.pages.push(p);
    d.sync_pages();
    let file = d.write();
    let b64 = base64::engine::general_purpose::STANDARD;
    let mut out = json!({ "data": b64.encode(&file), "rect": r.map(r2), "count": keys.len() });
    if v.get("pictures").and_then(|x| x.as_bool()).unwrap_or(false) {
        let pdf = Pdf::new(file).map_err(|_| "the drawing cannot be read")?;
        let png = bitmap(&pdf).ok_or("the drawing cannot be drawn")?;
        out["svg"] = json!(svg(&pdf, &png));
        out["png"] = json!(b64.encode(png));
    }
    Ok(out)
}

/// The first page with nothing behind it, as a PNG file (three pixels to a point, less when it is large).
fn bitmap(pdf: &Pdf) -> Option<Vec<u8>> {
    use hayro::{PixmapSettings, RenderCache, RenderSettings};
    let page = pdf.pages().first()?;
    let (w, h) = page.render_dimensions();
    let s = 3f32.min(4000.0 / w.max(h));
    let set = PixmapSettings { x_scale: s, y_scale: s, bg_color: hayro::vello_cpu::color::palette::css::TRANSPARENT };
    hayro::render(page, &RenderCache::new(), &crate::substitute::settings(RenderContent::PAGE), &RenderSettings::default(), &set).into_png().ok()
}

/// The first page as a vector picture. What has no words there (blends, masks, pictures) makes it the bitmap `png`
/// in a frame of the right size.
fn svg(pdf: &Pdf, png: &[u8]) -> String {
    let mut out = Pen2 { exact: true, ..Pen2::default() };
    let Some(page) = pdf.pages().first() else { return String::new() };
    let (w, h) = page.render_dimensions();
    let cache = InterpreterCache::new();
    let mut ctx = Context::new(page.initial_transform(true).to_kurbo(), Rect::new(0.0, 0.0, w as f64, h as f64), &cache, page.xref(), crate::substitute::settings(RenderContent::PAGE));
    interpret_page(page, &mut ctx, &mut out);
    let body = if out.exact && out.body.len() < 8_000_000 {
        out.body
    } else {
        format!("<image width=\"{w}\" height=\"{h}\" href=\"data:image/png;base64,{}\"/>", base64::engine::general_purpose::STANDARD.encode(png))
    };
    format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}pt\" height=\"{h}pt\" viewBox=\"0 0 {w} {h}\">{body}</svg>")
}

/// Writes what is drawn as the elements of a vector picture.
#[derive(Default)]
struct Pen2 {
    body: String,
    exact: bool,
    clips: usize,
}

fn path_text(p: &BezPath, t: Affine) -> String {
    use hayro::kurbo::PathEl::*;
    let mut s = String::new();
    for e in (t * p.clone()).elements() {
        let pts: &[_] = match e {
            MoveTo(p) => {
                s.push('M');
                &[*p]
            }
            LineTo(p) => {
                s.push('L');
                &[*p]
            }
            QuadTo(a, b) => {
                s.push('Q');
                &[*a, *b]
            }
            CurveTo(a, b, c) => {
                s.push('C');
                &[*a, *b, *c]
            }
            ClosePath => {
                s.push('Z');
                &[]
            }
        };
        for p in pts {
            let _ = write!(s, "{} {} ", r3(p.x), r3(p.y));
        }
    }
    s
}

fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

impl Pen2 {
    fn line(s: &StrokeProps, t: Affine, color: &str) -> String {
        let k = t.determinant().abs().sqrt();
        let mut a = format!(" stroke=\"{color}\" stroke-width=\"{}\"", r3((s.line_width as f64 * k).max(0.1)));
        match s.line_cap {
            Cap::Butt => {}
            Cap::Round => a += " stroke-linecap=\"round\"",
            Cap::Square => a += " stroke-linecap=\"square\"",
        }
        match s.line_join {
            Join::Miter => {
                let _ = write!(a, " stroke-miterlimit=\"{}\"", s.miter_limit.max(1.0));
            }
            Join::Round => a += " stroke-linejoin=\"round\"",
            Join::Bevel => a += " stroke-linejoin=\"bevel\"",
        }
        if !s.dash_array.is_empty() {
            let list: Vec<String> = s.dash_array.iter().map(|d| r3(*d as f64 * k).to_string()).collect();
            let _ = write!(a, " stroke-dasharray=\"{}\" stroke-dashoffset=\"{}\"", list.join(" "), r3(s.dash_offset as f64 * k));
        }
        a
    }
}

impl<'a> Device<'a> for Pen2 {
    fn draw_path(&mut self, path: &BezPath, props: DrawProps<'a>, mode: &DrawMode) {
        let Paint::Color(c) = &props.paint else {
            self.exact = false;
            return;
        };
        if props.soft_mask.is_some() || props.blend_mode != BlendMode::Normal {
            self.exact = false;
            return;
        }
        let c = c.to_rgba().to_rgba8();
        let color = format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]);
        let odd = |r: &FillRule| if *r == FillRule::EvenOdd { " fill-rule=\"evenodd\"" } else { "" };
        let look = match mode {
            DrawMode::Fill(r) => format!(" fill=\"{color}\"{}", odd(r)),
            DrawMode::Stroke(s) => format!(" fill=\"none\"{}", Self::line(s, props.transform, &color)),
            DrawMode::FillAndStroke(r, s) => format!(" fill=\"{color}\"{}{}", odd(r), Self::line(s, props.transform, &color)),
            DrawMode::Invisible => return,
        };
        let see = if c[3] < 255 { format!(" opacity=\"{}\"", r3(c[3] as f64 / 255.0)) } else { String::new() };
        let _ = write!(self.body, "<path d=\"{}\"{look}{see}/>", path_text(path, props.transform));
    }
    fn push_clip_path(&mut self, c: &ClipPath) {
        self.clips += 1;
        let odd = if c.fill == FillRule::EvenOdd { " clip-rule=\"evenodd\"" } else { "" };
        let n = self.clips;
        let _ = write!(self.body, "<clipPath id=\"c{n}\"><path d=\"{}\"{odd}/></clipPath><g clip-path=\"url(#c{n})\">", path_text(&c.path, Affine::IDENTITY));
    }
    fn pop_clip(&mut self) {
        self.body += "</g>";
    }
    fn push_transparency_group(&mut self, opacity: f32, mask: Option<SoftMask<'a>>, blend: BlendMode, _: bool, _: bool) {
        self.exact &= mask.is_none() && blend == BlendMode::Normal;
        let _ = write!(self.body, "<g opacity=\"{opacity}\">");
    }
    fn pop_transparency_group(&mut self) {
        self.body += "</g>";
    }
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {
        self.exact = false;
    }
    fn draw_glyph_run(&mut self, _: &GlyphRun<'_, 'a>, _: DrawProps<'a>, _: &DrawMode) {
        self.exact = false;
    }
}

/// `pasteShapes { page, data, rect?, angle? }`: the first page of the PDF `data` (what `pdf.copyShapes` gave, or any
/// other) as a drawing in the box `rect`, without one in its own size in the middle. The keys of the drawings in it
/// come back in the notes of the reply.
pub fn paste(m: &mut Model, v: &Value) -> Result<(), String> {
    let pi = usize_arg(v, "page")?;
    let page = *m.pages.get(pi).ok_or("page out of range")?;
    let bytes = crate::api::decode_b64(v.get("data").and_then(|x| x.as_str()).ok_or("pasteShapes.data missing")?)?;
    let src = crate::api::load_model(&bytes)?;
    let sp = *src.pages.first().ok_or("pasteShapes: no page in the file")?;
    let from = View::of(&src, sp);
    let (w, h) = from.size();
    let view = View::of(m, page);
    let (vw, vh) = view.size();
    let r = match v.get("rect") {
        Some(r) => {
            let r: Vec<f64> = r.as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
            Box4::try_from(r).ok().filter(|r| r.iter().all(|x| x.is_finite()) && r[2] > 0.0 && r[3] > 0.0).ok_or("pasteShapes.rect must be [x, y, w, h]")?
        }
        None => [(vw - w) / 2.0, (vh - h) / 2.0, w, h],
    };
    let insts = parse(&page_content(&src, sp)?);
    let res = resources(&src, sp);
    // The space of the drawing: that of the form the small page shows, or the page's own.
    let alone = match insts.as_slice() {
        [i] if i.op == "Do" && from.rot == 0 && from.bx[0] == 0.0 && from.bx[1] == 0.0 => form_of(&src, &res, i).map(|f| f.0),
        _ => None,
    };
    let form = match alone {
        Some(f) => copy_object(m, &src, f),
        None => {
            let res = crate::edit::copy_value(m, &src, &Obj::Dict(res));
            let up = invert(from.up_matrix()).ok_or("pasteShapes: no page in the file")?;
            let d = Dict::new().with("Type", name("XObject")).with("Subtype", name("Form")).with("BBox", nums(&from.bx)).with("Matrix", nums(&up)).with("Resources", res);
            m.add(flate_stream(d, &serialize(&insts)))
        }
    };
    let turn = {
        let a = -f64_arg(v, "angle", 0.0).to_radians();
        let (x, y) = (r[0] + r[2] / 2.0, vh - r[1] - r[3] / 2.0);
        mul(mul([1.0, 0.0, 0.0, 1.0, -x, -y], [a.cos(), a.sin(), -a.sin(), a.cos(), 0.0, 0.0]), [1.0, 0.0, 0.0, 1.0, x, y])
    };
    let put = mul(mul([r[2] / w, 0.0, 0.0, r[3] / h, r[0], vh - r[1] - r[3]], turn), view.up_matrix());
    let nm = crate::edit::add_resource(m, page, "XObject", "OmniDraw", Obj::Ref(form));
    crate::edit::overlay(m, page, &format!("q {} /{nm} Do Q\n", crate::edit::cm(put)));
    let (insts, shapes) = scan(m, page, false, false)?;
    let spot = insts.iter().rposition(|i| i.op == "Do" && matches!(i.args.first(), Some(Obj::Name(n)) if n == nm.as_bytes()));
    let now: Vec<String> = shapes.iter().filter(|s| s.key.len() > 1 && Some(s.key[0]) == spot).map(|s| s.key()).collect();
    m.notes.push(json!({ "op": "pasteShapes", "page": pi, "keys": now }));
    Ok(())
}
