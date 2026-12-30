//! Pictures as pixels: decoding, the looks a document gives them, and saving them again.
use image::{DynamicImage, ImageFormat, RgbaImage};
use std::io::Cursor;

/// The kind of a picture file from its first bytes.
pub fn kind(d: &[u8]) -> &'static str {
    match d {
        [0x89, b'P', b'N', b'G', ..] => "png",
        [0xFF, 0xD8, ..] => "jpg",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        [b'B', b'M', ..] => "bmp",
        [b'I', b'I', 42, 0, ..] | [b'M', b'M', 0, 42, ..] => "tif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
        [0xD7, 0xCD, 0xC6, 0x9A, ..] | [1, 0, 9, 0, 0, 3 | 1, ..] | [2, 0, 9, 0, 0, 3 | 1, ..] => "wmf",
        [1, 0, 0, 0, ..] if d.get(40..44) == Some(b" EMF") => "emf",
        [10, 0..=5, 1, 1 | 2 | 4 | 8, ..] => "pcx",
        _ => {
            let head = String::from_utf8_lossy(&d[..d.len().min(600)]);
            if head.contains("<svg") { "svg" } else { "" }
        }
    }
}

pub fn decode(d: &[u8]) -> Option<RgbaImage> {
    if kind(d) == "pcx" {
        return pcx(d);
    }
    if matches!(kind(d), "wmf" | "emf") {
        return crate::metafile::pixels(d);
    }
    let mut r = image::ImageReader::new(Cursor::new(d));
    r = match kind(d) {
        "png" => { r.set_format(ImageFormat::Png); r }
        "jpg" => { r.set_format(ImageFormat::Jpeg); r }
        "gif" => { r.set_format(ImageFormat::Gif); r }
        "bmp" => { r.set_format(ImageFormat::Bmp); r }
        "tif" => { r.set_format(ImageFormat::Tiff); r }
        "webp" => { r.set_format(ImageFormat::WebP); r }
        _ => return None,
    };
    r.decode().ok().map(|i| i.to_rgba8())
}

/// Old paintbrush files: runs of bytes, 1 to 8 bits a pixel in planes.
fn pcx(d: &[u8]) -> Option<RgbaImage> {
    let at = |i: usize| Some(u16::from_le_bytes([*d.get(i)?, *d.get(i + 1)?]) as usize);
    let (bits, planes, stride) = (*d.get(3)? as usize, *d.get(65)? as usize, at(66)?);
    let (w, h) = ((at(8)? + 1).checked_sub(at(4)?)?, (at(10)? + 1).checked_sub(at(6)?)?);
    if w * h > 100_000_000 || planes == 0 || planes > 4 {
        return None;
    }
    let mut rows = Vec::with_capacity(stride * planes * h);
    let mut i = 128;
    while rows.len() < stride * planes * h {
        let b = *d.get(i)?;
        i += 1;
        if d[2] == 1 && b >= 0xC0 {
            let v = *d.get(i)?;
            i += 1;
            rows.extend(std::iter::repeat_n(v, (b & 63) as usize));
        } else {
            rows.push(b);
        }
    }
    let pal = d.len().checked_sub(768).filter(|p| *p > 128).map(|p| &d[p..]);
    let mut out = RgbaImage::new(w as u32, h as u32);
    for y in 0..h {
        let row = &rows[y * stride * planes..];
        for x in 0..w {
            let get = |p: usize| row[p * stride + x * bits / 8] >> (8 - bits - x * bits % 8) & (((1u16 << bits) - 1) as u8);
            let c = match (bits, planes) {
                (8, 3 | 4) => [get(0), get(1), get(2)],
                (8, _) => { let v = get(0) as usize; pal.map_or([v as u8; 3], |p| [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]) }
                (1, 1) => [get(0) * 255; 3],
                _ => { let v = (0..planes).map(|p| (get(p) as usize) << (p * bits)).sum::<usize>() & 15; [d[16 + v * 3], d[17 + v * 3], d[18 + v * 3]] }
            };
            out.put_pixel(x as u32, y as u32, image::Rgba([c[0], c[1], c[2], 255]));
        }
    }
    Some(out)
}

/// Brightness and contrast in percent; effect 1 grey, 2 black and white, 3 a pattern of dots.
pub fn look(p: &mut RgbaImage, bright: i8, contrast: i8, effect: u8) {
    let b = bright as f32 * 2.55;
    let k = if contrast >= 0 { 1.0 + contrast as f32 / 100.0 * 3.0 } else { 1.0 + contrast as f32 / 100.0 };
    let curve: Vec<u8> = (0..256).map(|v| ((v as f32 - 128.0) * k + 128.0 + b).clamp(0.0, 255.0) as u8).collect();
    const DOTS: [u8; 16] = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (x, y, q) in p.enumerate_pixels_mut() {
        for v in &mut q.0[..3] {
            *v = curve[*v as usize];
        }
        if effect > 0 {
            let g = (q.0[0] as u32 * 299 + q.0[1] as u32 * 587 + q.0[2] as u32 * 114) / 1000;
            let v = match effect {
                1 => g as u8,
                2 => if g > 127 { 255 } else { 0 },
                _ => if g > DOTS[(y % 4 * 4 + x % 4) as usize] as u32 * 16 + 8 { 255 } else { 0 },
            };
            q.0[..3].fill(v);
        }
    }
}

pub fn png(p: &RgbaImage) -> Vec<u8> {
    let mut out = Cursor::new(vec![]);
    // Without transparency or colour there is no need to say so for every pixel.
    let _ = if p.pixels().any(|q| q.0[3] < 255) {
        p.write_to(&mut out, ImageFormat::Png)
    } else if p.pixels().all(|q| q.0[0] == q.0[1] && q.0[1] == q.0[2]) {
        image::GrayImage::from_raw(p.width(), p.height(), p.pixels().map(|q| q.0[0]).collect()).unwrap().write_to(&mut out, ImageFormat::Png)
    } else {
        image::RgbImage::from_raw(p.width(), p.height(), p.pixels().flat_map(|q| [q.0[0], q.0[1], q.0[2]]).collect()).unwrap().write_to(&mut out, ImageFormat::Png)
    };
    out.into_inner()
}
/// A small file for a picture: photographs as JPEG, drawings and clear ones as PNG; no more dots than
/// `most` across.
pub fn compact(p: &RgbaImage, most: u32) -> (&'static str, Vec<u8>) {
    let small;
    let p = if most > 0 && p.width() > most + most / 4 {
        let h = (p.height() as u64 * most as u64 / p.width() as u64).max(1) as u32;
        small = image::imageops::resize(p, most, h, image::imageops::FilterType::Triangle);
        &small
    } else { p };
    let mut seen = std::collections::HashSet::new();
    let photo = p.width() * p.height() > 4096 && p.pixels().all(|q| q.0[3] == 255) && p.pixels().any(|q| { seen.insert(q.0); seen.len() > 96 });
    if photo { if let Some(d) = save(p, "jpg", 88) { return ("jpg", d) } }
    ("png", png(p))
}
/// A picture for files a browser shows: (kind of `image/…`, data).
pub fn for_web(ext: &str, d: &[u8]) -> (String, Vec<u8>) {
    if matches!(ext, "png" | "jpg" | "jpeg" | "gif" | "webp") { return (ext.replace("jpg", "jpeg"), d.to_vec()) }
    match kind(d) {
        k @ ("png" | "jpg" | "gif" | "webp") => (k.replace("jpg", "jpeg"), d.to_vec()),
        "svg" => ("svg+xml".into(), d.to_vec()),
        _ => match decode(d) { Some(p) => { let (k, d) = compact(&p, 0); (k.replace("jpg", "jpeg"), d) } None => (ext.into(), d.to_vec()) },
    }
}
/// Any of the formats that can be written; pictures without transparency only for the ones that need it.
pub fn save(p: &RgbaImage, ext: &str, quality: u8) -> Option<Vec<u8>> {
    let mut out = Cursor::new(vec![]);
    let flat = || {
        let mut q = image::RgbImage::new(p.width(), p.height());
        for (a, b) in p.pixels().zip(q.pixels_mut()) {
            let t = a.0[3] as u32;
            b.0 = [0, 1, 2].map(|i| ((a.0[i] as u32 * t + 255 * (255 - t)) / 255) as u8);
        }
        DynamicImage::ImageRgb8(q)
    };
    match ext {
        "png" => return Some(png(p)),
        "jpg" | "jpeg" => flat().write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)).ok()?,
        "gif" => p.write_to(&mut out, ImageFormat::Gif).ok()?,
        "bmp" => flat().write_to(&mut out, ImageFormat::Bmp).ok()?,
        "tif" | "tiff" => flat().write_to(&mut out, ImageFormat::Tiff).ok()?,
        "webp" => p.write_to(&mut out, ImageFormat::WebP).ok()?,
        _ => return None,
    }
    Some(out.into_inner())
}
/// The picture as the window can show it: untouched when the browser knows it and nothing changes its look.
pub fn for_screen(d: &[u8], bright: i8, contrast: i8, effect: u8) -> Option<(String, Vec<u8>)> {
    let k = kind(d);
    if (bright, contrast, effect) == (0, 0, 0) && matches!(k, "png" | "jpg" | "gif" | "bmp" | "webp" | "svg") {
        return Some((k.into(), d.to_vec()));
    }
    let mut p = decode(d)?;
    look(&mut p, bright, contrast, effect);
    Some(("png".into(), png(&p)))
}
