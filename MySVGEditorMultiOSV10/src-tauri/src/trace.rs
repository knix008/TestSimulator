//! Trace bitmap, done by the Rust side: the picture is decoded here (an embedded data: URL or a file
//! next to the document), drawn small (`detail` pixels on its long side), its colours reduced to
//! `colors` by k-means, and the outline of each colour's area traced along pixel edges, simplified
//! and written as one even-odd path per colour, largest area first. The page only places the result.

use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::Path;
pub use svgcore::trace::TracedPath;
use svgcore::trace::trace_pixels;

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TraceRequest {
    pub href: String,
    #[serde(default)]
    pub resources_dir: Option<String>,
    #[serde(default = "default_colors")]
    pub colors: usize,
    #[serde(default = "default_detail")]
    pub detail: u32,
}

fn default_colors() -> usize {
    6
}
fn default_detail() -> u32 {
    160
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TraceResult {
    /// The grid the paths are drawn on (pixels of the reduced picture).
    pub width: u32,
    pub height: u32,
    /// The picture's own size (for fitting it into the <image> box).
    pub natural_width: u32,
    pub natural_height: u32,
    pub paths: Vec<TracedPath>,
}

/// The picture's bytes from a data: URL or a file (relative to `dir`).
fn picture_bytes(href: &str, dir: Option<&str>) -> Result<Vec<u8>, String> {
    if let Some(rest) = href.strip_prefix("data:") {
        let (meta, data) = rest.split_once(',').ok_or("A broken data: URL.")?;
        if meta.ends_with(";base64") {
            return base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|e| e.to_string());
        }
        return Ok(percent_decode(data));
    }
    let path = href.strip_prefix("file:///").unwrap_or(href);
    let full = match dir {
        Some(dir) if !Path::new(path).is_absolute() => Path::new(dir).join(path),
        _ => Path::new(path).to_path_buf(),
    };
    std::fs::read(&full).map_err(|e| format!("{}: {e}", full.display()))
}

fn percent_decode(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&text[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

pub fn trace(request: &TraceRequest) -> Result<TraceResult, String> {
    let bytes = picture_bytes(&request.href, request.resources_dir.as_deref())?;
    let picture = image::load_from_memory(&bytes).map_err(|e| format!("The picture could not be read: {e}"))?;
    let (nw, nh) = (picture.width().max(1), picture.height().max(1));
    let scale = (f64::from(request.detail.max(8)) / f64::from(nw.max(nh))).min(1.0);
    let w = ((f64::from(nw) * scale).round() as u32).max(2);
    let h = ((f64::from(nh) * scale).round() as u32).max(2);
    let small = picture.resize_exact(w, h, image::imageops::FilterType::Triangle).to_rgba8();
    let paths = trace_pixels(small.as_raw(), w as usize, h as usize, request.colors);
    Ok(TraceResult { width: w, height: h, natural_width: nw, natural_height: nh, paths })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traces_a_png_data_url() {
        let mut png = Vec::new();
        let img = image::RgbaImage::from_fn(8, 8, |x, _| if x < 4 { image::Rgba([0, 0, 0, 255]) } else { image::Rgba([255, 255, 255, 255]) });
        image::DynamicImage::ImageRgba8(img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let href = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png));
        let result = trace(&TraceRequest { href, resources_dir: None, colors: 2, detail: 160 }).unwrap();
        assert_eq!((result.width, result.height, result.natural_width), (8, 8, 8));
        assert_eq!(result.paths.len(), 2);
    }
}
