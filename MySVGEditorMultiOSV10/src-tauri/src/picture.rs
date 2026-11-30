//! Pictures put into a drawing, prepared by the Rust side: the file is read here, its size taken
//! from its header, and it becomes a data: URL in one step. A very large picture (its longer side
//! over `max_side` pixels) is scaled down first — embedded at full size it would cost the page its
//! whole decoded size in memory (a 24-megapixel photo: ~96 MB).

use base64::Engine;
use serde::Serialize;
use std::io::Cursor;
use std::path::Path;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Embedded {
    pub href: String,
    /// The embedded picture's size (0 when the format's header could not be read here).
    pub width: u32,
    pub height: u32,
    /// The file's own size when it was scaled down (else the same as width / height).
    pub original_width: u32,
    pub original_height: u32,
    pub scaled: bool,
}

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("jpg" | "jpeg" | "jfif") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        Some("avif") => "image/avif",
        Some("ico") => "image/x-icon",
        Some("tif" | "tiff") => "image/tiff",
        Some("svg") => "image/svg+xml",
        _ => "image/png",
    }
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Embeds picture bytes (`mime` as the file says).
pub fn embed_bytes(bytes: Vec<u8>, mime: &str, max_side: u32) -> Result<Embedded, String> {
    // The size from the header only (no decoding).
    let dims = image::ImageReader::new(Cursor::new(&bytes)).with_guessed_format().ok().and_then(|r| r.into_dimensions().ok());
    let Some((w, h)) = dims else {
        // A format this side does not read (e.g. AVIF, SVG): as it is; the page measures it.
        return Ok(Embedded { href: data_url(mime, &bytes), width: 0, height: 0, original_width: 0, original_height: 0, scaled: false });
    };
    if max_side == 0 || w.max(h) <= max_side {
        return Ok(Embedded { href: data_url(mime, &bytes), width: w, height: h, original_width: w, original_height: h, scaled: false });
    }
    let picture = image::load_from_memory(&bytes).map_err(|e| format!("The picture could not be read: {e}"))?;
    let k = f64::from(max_side) / f64::from(w.max(h));
    let (nw, nh) = (((f64::from(w) * k).round() as u32).max(1), ((f64::from(h) * k).round() as u32).max(1));
    let small = picture.resize_exact(nw, nh, image::imageops::FilterType::Lanczos3);
    // A JPEG stays JPEG (a photo); anything else becomes PNG (lossless: line art, transparency).
    let mut out = Vec::new();
    let mime = if mime == "image/jpeg" {
        let rgb = small.to_rgb8();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90).encode_image(&rgb).map_err(|e| e.to_string())?;
        "image/jpeg"
    } else {
        small.write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).map_err(|e| e.to_string())?;
        "image/png"
    };
    Ok(Embedded { href: data_url(mime, &out), width: nw, height: nh, original_width: w, original_height: h, scaled: true })
}

pub fn embed_file(path: &Path, max_side: u32) -> Result<Embedded, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    embed_bytes(bytes, mime_of(path), max_side)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32, alpha: bool) -> Vec<u8> {
        let img = image::RgbaImage::from_fn(w, h, |x, y| image::Rgba([(x % 256) as u8, (y % 256) as u8, 128, if alpha { 100 } else { 255 }]));
        let mut out = Vec::new();
        image::DynamicImage::ImageRgba8(img).write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }

    #[test]
    fn small_pictures_go_in_unchanged_with_their_size() {
        let bytes = png(40, 30, false);
        let e = embed_bytes(bytes.clone(), "image/png", 4096).unwrap();
        assert_eq!((e.width, e.height, e.scaled), (40, 30, false));
        assert_eq!(e.href, data_url("image/png", &bytes));
    }

    #[test]
    fn large_pictures_are_scaled_to_the_limit() {
        let e = embed_bytes(png(500, 250, true), "image/png", 100).unwrap();
        assert_eq!((e.width, e.height, e.original_width, e.original_height, e.scaled), (100, 50, 500, 250, true));
        assert!(e.href.starts_with("data:image/png;base64,"), "PNG stays PNG");
        // A JPEG stays JPEG.
        let mut jpg = Vec::new();
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(400, 200, image::Rgb([10, 20, 30]))).write_to(&mut Cursor::new(&mut jpg), image::ImageFormat::Jpeg).unwrap();
        let e = embed_bytes(jpg, "image/jpeg", 100).unwrap();
        assert!(e.href.starts_with("data:image/jpeg;base64,") && (e.width, e.height) == (100, 50));
    }

    #[test]
    fn unknown_formats_go_in_as_they_are() {
        let e = embed_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'/>".to_vec(), "image/svg+xml", 100).unwrap();
        assert_eq!((e.width, e.scaled), (0, false));
        assert!(e.href.starts_with("data:image/svg+xml;base64,"));
    }
}
