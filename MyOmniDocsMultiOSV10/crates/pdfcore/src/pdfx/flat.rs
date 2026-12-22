//! See-through things on a page, for levels that have none: the places where something shines through something
//! else are found, and drawn once as pictures that lie over them.

use crate::cstream::{mul, Mat};
use crate::geom::View;
use crate::layout::cut;
use crate::obj::{nums, Model};
use crate::pixels::Pixels;
use hayro::hayro_interpret::font::{Glyph, GlyphRun};
use hayro::hayro_interpret::pattern::Pattern;
use hayro::hayro_interpret::shading::ShadingType;
use hayro::hayro_interpret::{
    interpret_page, BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps, InterpreterCache, Paint, RenderContent, SoftMask,
};
use hayro::hayro_syntax::Pdf;
use hayro::kurbo::{Affine, BezPath, Point, Rect, Shape};

type Box4 = [f64; 4];

/// Follows what is drawn and keeps the places where it is see-through, in the page's space.
struct Finder {
    clip: Vec<Rect>,
    /// Groups around what is drawn now, and whether they are see-through as a whole.
    groups: Vec<bool>,
    /// Blends whose corners have screen colours count too: they cannot be told in inks.
    inks: bool,
    out: Vec<Rect>,
}

impl Finder {
    fn new(inks: bool) -> Finder {
        Finder { clip: vec![Rect::new(-1e6, -1e6, 1e6, 1e6)], groups: Vec::new(), inks, out: Vec::new() }
    }

    fn put(&mut self, r: Rect) {
        let r = r.intersect(self.clip[self.clip.len() - 1]);
        if r.width() > 0.0 && r.height() > 0.0 {
            self.out.push(r);
        }
    }

    fn paint(&self, p: &Paint<'_>) -> bool {
        match p {
            Paint::Color(c) => c.to_rgba().to_rgba8()[3] < 255,
            Paint::Pattern(p) => match &**p {
                Pattern::Shading(s) => {
                    let corners = matches!(&*s.shading.shading_type, ShadingType::TriangleMesh { function: None, .. } | ShadingType::PatchMesh { function: None, .. });
                    s.opacity < 1.0 || self.inks && corners && s.shading.color_space.num_components() == 3
                }
                Pattern::Tiling(t) => {
                    let mut f = Finder::new(self.inks);
                    t.interpret(&mut f, Affine::IDENTITY);
                    t.opacity < 1.0 || !f.out.is_empty()
                }
            },
        }
    }

    fn seen(&self, p: &Paint<'_>, mask: bool, blend: BlendMode) -> bool {
        mask || blend != BlendMode::Normal || self.groups.contains(&true) || self.paint(p)
    }
}

impl<'a> Device<'a> for Finder {
    fn draw_path(&mut self, path: &BezPath, p: DrawProps<'a>, mode: &DrawMode) {
        if !self.seen(&p.paint, p.soft_mask.is_some(), p.blend_mode) {
            return;
        }
        let b = p.transform.transform_rect_bbox(path.bounding_box());
        let w = match mode {
            DrawMode::Stroke(s) | DrawMode::FillAndStroke(_, s) => f64::from(s.line_width) * p.transform.determinant().abs().sqrt(),
            DrawMode::Invisible => return,
            DrawMode::Fill(_) => 0.0,
        };
        self.put(b.inflate(w + 0.2, w + 0.2));
    }
    fn push_clip_path(&mut self, c: &ClipPath) {
        let r = c.path.bounding_box().intersect(self.clip[self.clip.len() - 1]);
        self.clip.push(r);
    }
    fn pop_clip(&mut self) {
        if self.clip.len() > 1 {
            self.clip.pop();
        }
    }
    fn push_transparency_group(&mut self, opacity: f32, mask: Option<SoftMask<'a>>, blend: BlendMode, _: bool, _: bool) {
        self.groups.push(opacity < 1.0 || mask.is_some() || blend != BlendMode::Normal);
    }
    fn pop_transparency_group(&mut self) {
        self.groups.pop();
    }
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, p: DrawProps<'a>, mode: &DrawMode) {
        if matches!(mode, DrawMode::Invisible) || !self.seen(&p.paint, p.soft_mask.is_some(), p.blend_mode) {
            return;
        }
        for g in run.glyphs() {
            let w = match &**g {
                Glyph::Outline(o) => o.advance_width(),
                Glyph::Type3(t) => t.advance_width(),
            };
            let t = p.transform * g.transform();
            let b = t.transform_rect_bbox(Rect::new(-300.0, -450.0, f64::from(w.unwrap_or(1000.0)) + 300.0, 1150.0));
            if t.transform_rect_bbox(Rect::from_origin_size(Point::ORIGIN, (1.0, 1.0))).is_finite() {
                self.put(b);
            }
        }
    }
    fn draw_image(&mut self, image: Image<'a, '_>, p: ImageDrawProps<'a>) {
        let around = p.soft_mask.is_some() || p.blend_mode != BlendMode::Normal || self.groups.contains(&true);
        let see = around
            || match &image {
                Image::Stencil(s) => {
                    let mut see = false;
                    s.with_stencil(|_, paint| see = self.paint(paint), None);
                    see
                }
                Image::Raster(r) => {
                    let d = r.stream().dict();
                    let mut half = false;
                    if d.contains_key(&b"SMask"[..]) || d.contains_key(&b"SMaskInData"[..]) {
                        r.with_rgba(|_, a| half = a.is_some_and(|a| a.data.iter().any(|v| *v != 0 && *v != 255)), None);
                    }
                    half
                }
            };
        if see {
            self.put(p.transform.transform_rect_bbox(Rect::new(0.0, 0.0, image.width() as f64, image.height() as f64)));
        }
    }
}

/// Places that touch become one; nearly the whole page becomes the whole page.
fn joined(mut list: Vec<Rect>, page: Rect) -> Vec<Rect> {
    let mut out: Vec<Rect> = Vec::new();
    while let Some(mut r) = list.pop() {
        r = r.intersect(page);
        if r.width() <= 0.0 || r.height() <= 0.0 {
            continue;
        }
        while let Some(i) = out.iter().position(|o| o.inflate(1.5, 1.5).overlaps(r)) {
            r = r.union(out.swap_remove(i));
        }
        out.push(r);
    }
    let all: f64 = out.iter().map(|r| r.area()).sum();
    if all > page.area() * 0.6 || out.len() > 60 {
        return vec![page];
    }
    out
}

/// The see-through places of one page (with its notes as they print), joined as for the pictures: boxes
/// `[x0, y0, x1, y1]` in the page's space.
pub fn areas(m: &Model, page: usize) -> Result<Vec<[f64; 4]>, String> {
    let pdf = crate::api::single_page(m, page, |c, p| {
        let media = c.dict(p).and_then(|d| c.rect(d.get("MediaBox"))).unwrap_or(View::of(c, p).bx);
        if let Some(d) = c.dict_mut(p) {
            d.set("MediaBox", nums(&media));
            d.remove("CropBox");
            d.remove("Rotate");
        }
    })?;
    let id = *m.pages.get(page).ok_or("page out of range")?;
    let b: Box4 = View::of(m, id).bx;
    let media = m.dict(id).and_then(|d| m.rect(d.get("MediaBox"))).unwrap_or(b);
    let sheet = Rect::new(media[0], media[1], media[2], media[3]);
    let p = pdf.pages().first().ok_or("no page")?;
    let cache = InterpreterCache::new();
    let mut ctx = Context::new(Affine::IDENTITY, sheet.inflate(1e4, 1e4), &cache, p.xref(), crate::substitute::settings(RenderContent::PAGE | RenderContent::ANNOTATIONS));
    let mut f = Finder::new(false);
    interpret_page(p, &mut ctx, &mut f);
    Ok(joined(f.out, sheet).into_iter().map(|r| [r.x0, r.y0, r.x1, r.y1]).collect())
}

/// The pages' pictures of their see-through places: `(page, box in the page's space, pixels)`.
/// `m` is the document as it was, with nothing left that is drawn over the pages.
pub fn pictures(m: &Model, inks: bool, dpi: f64, mut done: impl FnMut(u32, Mat, Pixels)) -> Result<(), String> {
    // The whole sheet, upright.
    let mut c = m.clone();
    for p in c.pages.clone() {
        let media = c.dict(p).and_then(|d| c.rect(d.get("MediaBox"))).unwrap_or(View::of(&c, p).bx);
        if let Some(d) = c.dict_mut(p) {
            d.set("MediaBox", nums(&media));
            d.remove("CropBox");
            d.remove("Rotate");
            d.remove("Annots");
        }
    }
    let pdf = Pdf::new(c.write()).map_err(|_| "invalid PDF")?;
    let cache = InterpreterCache::new();
    for (i, page) in pdf.pages().iter().enumerate() {
        let Some(&id) = m.pages.get(i) else { break };
        let b: Box4 = View::of(&c, id).bx;
        let sheet = Rect::new(b[0], b[1], b[2], b[3]);
        let mut ctx = Context::new(Affine::IDENTITY, sheet.inflate(1e4, 1e4), &cache, page.xref(), crate::substitute::settings(RenderContent::PAGE));
        let mut f = Finder::new(inks);
        interpret_page(page, &mut ctx, &mut f);
        let zones = joined(f.out, sheet);
        if zones.is_empty() {
            continue;
        }
        let pix = crate::api::render_pixmap(&pdf, i, dpi / 72.0, false)?;
        let k = f64::from(pix.width()) / sheet.width();
        for z in zones {
            // Cut along whole pixels, and put exactly there.
            let at = [z.x0 - b[0], b[3] - z.y1, z.x1 - b[0], b[3] - z.y0];
            let (x, y) = ((at[0] * k).floor().max(0.0) / k, (at[1] * k).floor().max(0.0) / k);
            let Some(p) = cut(&pix, at, k) else { continue };
            let (w, h) = (p.w as f64 / k, p.h as f64 / k);
            done(id, mul([w, 0.0, 0.0, h, 0.0, 0.0], [1.0, 0.0, 0.0, 1.0, b[0] + x, b[3] - y - h]), p);
        }
    }
    Ok(())
}
