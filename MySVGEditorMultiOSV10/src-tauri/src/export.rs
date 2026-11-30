//! Export done by the Rust side: the drawing (SVG text) is rendered by resvg, encoded as a picture
//! (PNG, JPEG, WebP, AVIF, GIF, BMP, TIFF, ICO) or converted to a vector PDF by svg2pdf, and
//! written to the file — no canvas in the page, so a large export does not swell the web view's
//! memory.
//!
//! The page sends the SVG already cut to the exported area: its viewBox is the area and its width
//! and height are the size wanted (pixels for pictures, CSS pixels for PDF).

use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    /// The SVG text (viewBox = the exported area, width / height = the output size).
    pub svg: String,
    /// png | jpeg | webp | avif | gif | bmp | tiff | ico | pdf
    pub format: String,
    /// Where pictures with relative paths are looked up (the document's folder).
    #[serde(default)]
    pub resources_dir: Option<PathBuf>,
    /// A CSS colour under the drawing ('' or none: transparent; formats without transparency get white).
    #[serde(default)]
    pub background: Option<String>,
    /// 0..1 for JPEG and AVIF.
    #[serde(default = "default_quality")]
    pub quality: f32,
    /// The PDF's title.
    #[serde(default)]
    pub title: Option<String>,
}

fn default_quality() -> f32 {
    0.92
}

/// The system fonts, read once (only their names and where they are; the files are mapped on use).
fn fonts() -> Arc<usvg::fontdb::Database> {
    static DB: OnceLock<Arc<usvg::fontdb::Database>> = OnceLock::new();
    DB.get_or_init(|| {
        let mut db = usvg::fontdb::Database::new();
        db.load_system_fonts();
        // Generic families the way browsers map them on each system.
        if cfg!(windows) {
            db.set_sans_serif_family("Segoe UI");
            db.set_serif_family("Times New Roman");
            db.set_monospace_family("Consolas");
        }
        Arc::new(db)
    })
    .clone()
}

fn parse(svg: &str, resources_dir: Option<&Path>) -> Result<usvg::Tree, String> {
    let options = usvg::Options { resources_dir: resources_dir.map(Path::to_path_buf), fontdb: fonts(), ..usvg::Options::default() };
    usvg::Tree::from_str(svg, &options).map_err(|error| format!("The drawing could not be read: {error}"))
}

/// Parses a CSS colour (#rgb, #rrggbb, #rrggbbaa, rgb()/rgba(), a few names). None: transparent.
pub fn parse_colour(text: &str) -> Option<[u8; 4]> {
    let t = text.trim().to_ascii_lowercase();
    if t.is_empty() || t == "none" || t == "transparent" {
        return None;
    }
    let named = match t.as_str() {
        "white" => Some([255, 255, 255, 255]),
        "black" => Some([0, 0, 0, 255]),
        _ => None,
    };
    if named.is_some() {
        return named;
    }
    if let Some(hex) = t.strip_prefix('#') {
        let digit = |i: usize| u8::from_str_radix(&hex[i..i + 1], 16).ok();
        let pair = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
        return match hex.len() {
            3 => Some([digit(0)? * 17, digit(1)? * 17, digit(2)? * 17, 255]),
            6 => Some([pair(0)?, pair(2)?, pair(4)?, 255]),
            8 => Some([pair(0)?, pair(2)?, pair(4)?, pair(6)?]),
            _ => None,
        };
    }
    let inner = t.strip_prefix("rgba(").or_else(|| t.strip_prefix("rgb("))?.strip_suffix(')')?;
    let parts: Vec<f32> = inner.split(|c| c == ',' || c == ' ' || c == '/').filter(|s| !s.is_empty()).filter_map(|s| s.parse().ok()).collect();
    if parts.len() < 3 {
        return None;
    }
    let alpha = parts.get(3).map(|a| if *a <= 1.0 { a * 255.0 } else { *a }).unwrap_or(255.0);
    Some([parts[0].clamp(0.0, 255.0) as u8, parts[1].clamp(0.0, 255.0) as u8, parts[2].clamp(0.0, 255.0) as u8, alpha.clamp(0.0, 255.0) as u8])
}

/// The drawing as straight (not premultiplied) RGBA pixels at its own size, on `background`.
pub fn render_rgba(svg: &str, resources_dir: Option<&Path>, background: Option<[u8; 4]>) -> Result<(u32, u32, Vec<u8>), String> {
    let tree = parse(svg, resources_dir)?;
    let size = tree.size().to_int_size();
    let (w, h) = (size.width().max(1), size.height().max(1));
    if u64::from(w) * u64::from(h) > 16384 * 16384 {
        return Err(format!("{w} × {h} pixels is too large."));
    }
    let mut pixmap = tiny_skia::Pixmap::new(w, h).ok_or("The picture could not be made (out of memory?).")?;
    if let Some([r, g, b, a]) = background {
        pixmap.fill(tiny_skia::Color::from_rgba8(r, g, b, a));
    }
    resvg::render(&tree, tiny_skia::Transform::identity(), &mut pixmap.as_mut());
    // tiny-skia keeps premultiplied colour; encoders want it straight.
    let mut data = pixmap.take();
    for px in data.chunks_exact_mut(4) {
        let a = px[3];
        if a != 0 && a != 255 {
            for c in &mut px[..3] {
                *c = ((u16::from(*c) * 255 + u16::from(a) / 2) / u16::from(a)).min(255) as u8;
            }
        }
    }
    Ok((w, h, data))
}

fn flatten_on(rgba: &mut [u8], colour: [u8; 3]) {
    for px in rgba.chunks_exact_mut(4) {
        let a = u16::from(px[3]);
        for (i, c) in px[..3].iter_mut().enumerate() {
            *c = ((u16::from(*c) * a + u16::from(colour[i]) * (255 - a) + 127) / 255) as u8;
        }
        px[3] = 255;
    }
}

/// Encodes straight RGBA pixels as a picture file.
pub fn encode(rgba: Vec<u8>, w: u32, h: u32, format: &str, quality: f32) -> Result<Vec<u8>, String> {
    use image::ImageEncoder;
    let mut out = Vec::new();
    let quality_100 = (quality.clamp(0.01, 1.0) * 100.0).round() as u8;
    let rgb_of = |rgba: &[u8]| -> Vec<u8> { rgba.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect() };
    let err = |e: image::ImageError| e.to_string();
    match format {
        "png" => image::codecs::png::PngEncoder::new_with_quality(&mut out, image::codecs::png::CompressionType::Default, image::codecs::png::FilterType::Adaptive)
            .write_image(&rgba, w, h, image::ExtendedColorType::Rgba8)
            .map_err(err)?,
        "jpeg" | "jpg" => {
            let mut flat = rgba;
            flatten_on(&mut flat, [255, 255, 255]);
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality_100).write_image(&rgb_of(&flat), w, h, image::ExtendedColorType::Rgb8).map_err(err)?
        }
        "bmp" => {
            let mut flat = rgba;
            flatten_on(&mut flat, [255, 255, 255]);
            image::codecs::bmp::BmpEncoder::new(&mut out).write_image(&rgb_of(&flat), w, h, image::ExtendedColorType::Rgb8).map_err(err)?
        }
        "webp" => image::codecs::webp::WebPEncoder::new_lossless(&mut out).write_image(&rgba, w, h, image::ExtendedColorType::Rgba8).map_err(err)?,
        "tiff" | "tif" => {
            let mut cursor = std::io::Cursor::new(Vec::new());
            image::codecs::tiff::TiffEncoder::new(&mut cursor).write_image(&rgba, w, h, image::ExtendedColorType::Rgba8).map_err(err)?;
            out = cursor.into_inner();
        }
        "gif" => {
            // 256 colours (NeuQuant); pixels under half alpha are see-through.
            let mut frame = image::RgbaImage::from_raw(w, h, rgba).ok_or("bad pixel data")?;
            for p in frame.pixels_mut() {
                p.0[3] = if p.0[3] < 128 { 0 } else { 255 };
            }
            let mut encoder = image::codecs::gif::GifEncoder::new_with_speed(&mut out, 10);
            encoder.encode_frame(image::Frame::new(frame)).map_err(err)?;
            drop(encoder);
        }
        "ico" => {
            // An icon is at most 256 × 256: larger drawings are fitted.
            let img = image::RgbaImage::from_raw(w, h, rgba).ok_or("bad pixel data")?;
            let img = if w > 256 || h > 256 {
                let k = 256.0 / f64::from(w.max(h));
                image::imageops::resize(&img, ((f64::from(w) * k).round() as u32).max(1), ((f64::from(h) * k).round() as u32).max(1), image::imageops::FilterType::Lanczos3)
            } else {
                img
            };
            let (iw, ih) = img.dimensions();
            image::codecs::ico::IcoEncoder::new(&mut out).write_image(img.as_raw(), iw, ih, image::ExtendedColorType::Rgba8).map_err(err)?
        }
        "avif" => {
            let pixels: Vec<ravif::RGBA8> = rgba.chunks_exact(4).map(|p| ravif::RGBA8::new(p[0], p[1], p[2], p[3])).collect();
            let q = f32::from(quality_100);
            out = ravif::Encoder::new()
                .with_quality(q)
                .with_alpha_quality(q)
                .with_speed(6)
                .encode_rgba(ravif::Img::new(&pixels[..], w as usize, h as usize))
                .map_err(|error| error.to_string())?
                .avif_file;
        }
        other => return Err(format!("Unknown picture format: {other}")),
    }
    Ok(out)
}

/// A vector PDF of the drawing: one page the drawing's size (CSS pixels at 96 per inch).
pub fn pdf(svg: &str, resources_dir: Option<&Path>, title: Option<&str>) -> Result<Vec<u8>, String> {
    let tree = parse(svg, resources_dir)?;
    let mut conversion = svg2pdf::ConversionOptions::default();
    conversion.embed_text = true;
    let page = svg2pdf::PageOptions { dpi: 96.0 };
    let _ = title; // svg2pdf writes no document info; the file name carries the title.
    svg2pdf::to_pdf(&tree, conversion, page).map_err(|error| format!("PDF: {error}"))
}

/// Renders or converts and returns the file's bytes and the picture's size (0 × 0 for PDF).
pub fn export_bytes(request: &ExportRequest) -> Result<(Vec<u8>, u32, u32), String> {
    let dir = request.resources_dir.as_deref();
    if request.format == "pdf" {
        return Ok((pdf(&request.svg, dir, request.title.as_deref())?, 0, 0));
    }
    let background = request.background.as_deref().and_then(parse_colour);
    let (w, h, rgba) = render_rgba(&request.svg, dir, background)?;
    Ok((encode(rgba, w, h, &request.format, request.quality)?, w, h))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30" viewBox="0 0 40 30"><rect x="0" y="0" width="20" height="30" fill="#ff0000"/></svg>"##;

    #[test]
    fn colours() {
        assert_eq!(parse_colour("#fff"), Some([255, 255, 255, 255]));
        assert_eq!(parse_colour("#336699"), Some([0x33, 0x66, 0x99, 255]));
        assert_eq!(parse_colour("rgba(10, 20, 30, 0.5)"), Some([10, 20, 30, 127]));
        assert_eq!(parse_colour(""), None);
        assert_eq!(parse_colour("transparent"), None);
    }

    #[test]
    fn renders_the_drawing_at_its_size_with_transparency() {
        let (w, h, px) = render_rgba(SVG, None, None).unwrap();
        assert_eq!((w, h), (40, 30));
        assert_eq!(&px[..4], &[255, 0, 0, 255]); // left half red
        assert_eq!(px[(10 * 40 + 30) * 4 + 3], 0); // right half transparent
        let (_, _, px) = render_rgba(SVG, None, parse_colour("#0000ff")).unwrap();
        assert_eq!(&px[(10 * 40 + 30) * 4..(10 * 40 + 30) * 4 + 4], &[0, 0, 255, 255]);
    }

    #[test]
    fn every_format_round_trips_through_a_decoder() {
        for (format, guess) in [("png", image::ImageFormat::Png), ("jpeg", image::ImageFormat::Jpeg), ("webp", image::ImageFormat::WebP), ("gif", image::ImageFormat::Gif), ("bmp", image::ImageFormat::Bmp), ("tiff", image::ImageFormat::Tiff), ("ico", image::ImageFormat::Ico)] {
            let (w, h, px) = render_rgba(SVG, None, None).unwrap();
            let bytes = encode(px, w, h, format, 0.9).unwrap();
            assert_eq!(image::guess_format(&bytes).unwrap(), guess, "{format}");
            let img = image::load_from_memory(&bytes).unwrap().to_rgba8();
            assert_eq!(img.dimensions(), (40, 30), "{format}");
            let left = img.get_pixel(2, 2).0;
            assert!(left[0] > 200 && left[1] < 60 && left[2] < 60, "{format}: {left:?}");
            let right = img.get_pixel(35, 15).0;
            match format {
                "jpeg" | "bmp" => assert!(right[0] > 240 && right[1] > 240 && right[2] > 240, "{format} on white: {right:?}"),
                _ => assert!(right[3] < 10, "{format} keeps transparency: {right:?}"),
            }
        }
    }

    #[test]
    fn avif_is_written() {
        let (w, h, px) = render_rgba(SVG, None, None).unwrap();
        let bytes = encode(px, w, h, "avif", 0.8).unwrap();
        assert_eq!(&bytes[4..12], b"ftypavif");
    }

    #[test]
    fn pdf_is_vector_and_page_sized() {
        let bytes = pdf(SVG, None, Some("Test")).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        let text = String::from_utf8_lossy(&bytes);
        // 40 × 30 CSS pixels = 30 × 22.5 pt.
        assert!(text.contains("/MediaBox [0 0 30 22.5]"), "{}", &text[..text.len().min(600)]);
        assert!(!text.contains("/Subtype /Image"), "the rectangle stays a vector");
    }

    #[test]
    fn text_uses_system_fonts() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><text x="4" y="30" font-size="28" font-family="sans-serif" fill="#000">Abc</text></svg>"##;
        let (_, _, px) = render_rgba(svg, None, None).unwrap();
        assert!(px.chunks_exact(4).any(|p| p[3] > 200), "the text was drawn");
    }
}
