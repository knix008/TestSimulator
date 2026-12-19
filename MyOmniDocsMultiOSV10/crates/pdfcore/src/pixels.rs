//! Pictures as pixels: whatever a picture is stored as (JPEG, JPEG 2000, fax, bi-level, indexed, CMYK …),
//! the renderer decodes it and this module hands the pixels on (to redact, scale down, export).

use crate::edit::empty_model;
use crate::obj::{flate_stream, name, nums, Dict, Model, Obj, Stream};
use hayro::hayro_interpret::font::GlyphRun;
use hayro::hayro_interpret::{
    interpret_page, BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageData, ImageDrawProps, InterpreterCache, RenderContent, SoftMask,
};
use hayro::hayro_syntax::Pdf;
use hayro::kurbo::{Affine, BezPath, Rect};
use std::sync::Arc;

/// A decoded picture. A stencil has no colours: `alpha` says where it paints.
#[derive(Clone, Debug)]
pub struct Pixels {
    pub w: usize,
    pub h: usize,
    /// One (grey) or three (red, green, blue) bytes a pixel; empty for a stencil.
    pub data: Vec<u8>,
    pub gray: bool,
    /// One byte a pixel, 255 = opaque.
    pub alpha: Option<Vec<u8>>,
    pub stencil: bool,
}

struct Grab(Option<Pixels>);

fn scaled(d: &[u8], w: usize, h: usize, nw: usize, nh: usize) -> Vec<u8> {
    if (w, h) == (nw, nh) {
        return d.to_vec();
    }
    let mut out = Vec::with_capacity(nw * nh);
    for y in 0..nh {
        for x in 0..nw {
            out.push(d.get((y * h / nh) * w + x * w / nw).copied().unwrap_or(255));
        }
    }
    out
}

impl<'a> Device<'a> for Grab {
    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_glyph_run(&mut self, _: &GlyphRun<'_, 'a>, _: DrawProps<'a>, _: &DrawMode) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
    fn draw_image(&mut self, image: Image<'a, '_>, _: ImageDrawProps<'a>) {
        let got = &mut self.0;
        match image {
            Image::Stencil(s) => s.with_stencil(
                |l, _| *got = Some(Pixels { w: l.width as usize, h: l.height as usize, data: Vec::new(), gray: true, alpha: Some(l.data), stencil: true }),
                None,
            ),
            Image::Raster(r) => r.with_rgba(
                |d, a| {
                    let (w, h) = (d.width() as usize, d.height() as usize);
                    let (data, gray) = match d {
                        ImageData::Rgb(d) => (d.data, false),
                        ImageData::Luma(d) => (d.data, true),
                    };
                    let alpha = a.map(|a| scaled(&a.data, a.width as usize, a.height as usize, w, h)).filter(|a| a.iter().any(|&v| v != 255));
                    *got = Some(Pixels { w, h, data, gray, alpha, stencil: false });
                },
                None,
            ),
        }
    }
}

/// The pixels of a picture object of the document (`res` = the resources its colour space is named in).
pub fn decode(m: &Model, image: u32, res: Option<&Dict>) -> Option<Pixels> {
    // A document with only this picture on its page.
    let mut one = empty_model();
    let im = crate::edit::copy_object(&mut one, m, image);
    let mut r = Dict::new().with("XObject", Dict::new().with("Im0", Obj::Ref(im)));
    if let Some(spaces) = res.and_then(|r| r.get("ColorSpace")).and_then(|o| m.rdict(o)) {
        let spaces = crate::edit::copy_value(&mut one, m, &Obj::Dict(spaces.clone()));
        r.set("ColorSpace", spaces);
    }
    if let Some(d) = one.dict_mut(im) {
        d.remove("OC");
    }
    let content = one.add(flate_stream(Dict::new(), b"0 g 100 0 0 100 0 0 cm /Im0 Do"));
    let page = one.add(Dict::new().with("Type", name("Page")).with("MediaBox", nums(&[0.0, 0.0, 100.0, 100.0])).with("Resources", r).with("Contents", Obj::Ref(content)));
    one.pages.push(page);
    one.sync_pages();
    let pdf = Pdf::new(one.write()).ok()?;
    let p = pdf.pages().first()?;
    let cache = InterpreterCache::new();
    let mut ctx = Context::new(Affine::IDENTITY, Rect::new(-1e3, -1e3, 1e3, 1e3), &cache, p.xref(), crate::substitute::settings(RenderContent::PAGE));
    let mut dev = Grab(None);
    interpret_page(p, &mut ctx, &mut dev);
    dev.0.filter(|p| p.w > 0 && p.h > 0 && (p.stencil || p.data.len() >= p.w * p.h * if p.gray { 1 } else { 3 }))
}

/// Puts pixels back as a picture object's stream (losslessly packed); the mask becomes an object of its own.
pub fn encode(m: &mut Model, p: &Pixels) -> Stream {
    let base = Dict::new().with("Type", name("XObject")).with("Subtype", name("Image")).with("Width", p.w).with("Height", p.h);
    if p.stencil {
        let a = p.alpha.as_deref().unwrap_or_default();
        let row = p.w.div_ceil(8);
        // A clear bit paints.
        let mut bits = vec![0xffu8; row * p.h];
        for y in 0..p.h {
            for x in 0..p.w {
                if a.get(y * p.w + x).copied().unwrap_or(0) >= 128 {
                    bits[y * row + x / 8] &= !(0x80 >> (x % 8));
                }
            }
        }
        return flate_stream(base.with("ImageMask", true).with("BitsPerComponent", 1), &bits);
    }
    let mut d = base.clone().with("BitsPerComponent", 8).with("ColorSpace", name(if p.gray { "DeviceGray" } else { "DeviceRGB" }));
    if let Some(a) = &p.alpha {
        let sm = m.add(flate_stream(base.with("BitsPerComponent", 8).with("ColorSpace", name("DeviceGray")), a));
        d.set("SMask", Obj::Ref(sm));
    }
    flate_stream(d, &p.data)
}

impl Pixels {
    /// As a PNG file.
    pub fn png(&self) -> Option<Vec<u8>> {
        let a = self.alpha.as_deref().filter(|a| a.len() >= self.w * self.h);
        let n = self.w * self.h;
        let (color, data): (png::ColorType, Vec<u8>) = match (self.stencil, self.gray, a) {
            (true, _, a) => (png::ColorType::GrayscaleAlpha, (0..n).flat_map(|i| [0, a.map_or(255, |a| a[i])]).collect()),
            (_, true, None) => (png::ColorType::Grayscale, self.data[..n].to_vec()),
            (_, true, Some(a)) => (png::ColorType::GrayscaleAlpha, (0..n).flat_map(|i| [self.data[i], a[i]]).collect()),
            (_, false, None) => (png::ColorType::Rgb, self.data[..n * 3].to_vec()),
            (_, false, Some(a)) => (png::ColorType::Rgba, (0..n).flat_map(|i| [self.data[i * 3], self.data[i * 3 + 1], self.data[i * 3 + 2], a[i]]).collect()),
        };
        png_file(self.w, self.h, color, &data)
    }
}

/// A PNG file of 8-bit samples.
pub fn png_file(w: usize, h: usize, color: png::ColorType, data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut e = png::Encoder::new(&mut out, w as u32, h as u32);
    e.set_color(color);
    e.set_depth(png::BitDepth::Eight);
    let mut wr = e.write_header().ok()?;
    wr.write_image_data(data).ok()?;
    wr.finish().ok()?;
    Some(out)
}

/// The file a picture is stored as, when it is one by itself (a plain JPEG or JPEG 2000).
pub fn stored_file(m: &Model, image: u32) -> Option<(Arc<Vec<u8>>, &'static str)> {
    let Some(Obj::Stream(s)) = m.get(image) else { return None };
    if ["SMask", "Mask", "Decode"].iter().any(|k| s.dict.contains(k)) {
        return None;
    }
    let f = match s.dict.get("Filter").map(|o| m.resolve(o)) {
        Some(Obj::Name(n)) => n.clone(),
        Some(Obj::Array(a)) if a.len() == 1 => match m.resolve(&a[0]) {
            Obj::Name(n) => n.clone(),
            _ => return None,
        },
        _ => return None,
    };
    match f.as_slice() {
        b"DCTDecode" | b"DCT" => {
            // Four-colour JPEGs show wrongly in most programs.
            let comps = s.data.windows(10).find(|w| w[0] == 0xff && matches!(w[1], 0xc0..=0xc2)).map(|w| w[9]);
            (comps != Some(4)).then(|| (s.data.clone(), "jpg"))
        }
        b"JPXDecode" => Some((s.data.clone(), "jp2")),
        _ => None,
    }
}
