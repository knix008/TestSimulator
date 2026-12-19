//! Build a PDF from images, one image per page.

use crate::edit::empty_model;
use crate::obj::{flate_stream, name, nums, Dict, Model, Obj, Stream};
use base64::Engine as _;
use serde_json::Value;

struct Jpeg {
    w: u32,
    h: u32,
    comps: u8,
}

fn jpeg_info(d: &[u8]) -> Option<Jpeg> {
    if d.len() < 4 || d[0] != 0xff || d[1] != 0xd8 {
        return None;
    }
    let mut i = 2;
    while i + 4 <= d.len() {
        if d[i] != 0xff {
            i += 1;
            continue;
        }
        let marker = d[i + 1];
        if marker == 0xff {
            i += 1;
            continue;
        }
        if (0xd0..=0xd9).contains(&marker) || marker == 0x01 {
            i += 2;
            continue;
        }
        let len = u16::from_be_bytes([d[i + 2], d[i + 3]]) as usize;
        let is_sof = matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc);
        if is_sof && i + 9 < d.len() {
            let h = u16::from_be_bytes([d[i + 5], d[i + 6]]) as u32;
            let w = u16::from_be_bytes([d[i + 7], d[i + 8]]) as u32;
            return Some(Jpeg { w, h, comps: d[i + 9] });
        }
        i += 2 + len;
    }
    None
}

pub(crate) fn image_object(m: &mut Model, data: &[u8], kind: &str) -> Result<(u32, u32, u32), String> {
    let is_png = kind == "png" || data.starts_with(b"\x89PNG");
    if !is_png {
        let j = jpeg_info(data).ok_or("not a JPEG image")?;
        let cs = match j.comps {
            1 => "DeviceGray",
            4 => "DeviceCMYK",
            _ => "DeviceRGB",
        };
        let mut d = Dict::new()
            .with("Type", name("XObject"))
            .with("Subtype", name("Image"))
            .with("Width", j.w as i64)
            .with("Height", j.h as i64)
            .with("ColorSpace", name(cs))
            .with("BitsPerComponent", 8)
            .with("Filter", name("DCTDecode"));
        if j.comps == 4 {
            // Four-channel JPEGs are almost always stored inverted.
            d.set("Decode", nums(&[1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0]));
        }
        let id = m.add(Stream { dict: d, data: std::sync::Arc::new(data.to_vec()) });
        return Ok((id, j.w, j.h));
    }
    let mut dec = png::Decoder::new(std::io::Cursor::new(data));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec.read_info().map_err(|e| format!("PNG: {e}"))?;
    let mut buf = vec![0; reader.output_buffer_size().ok_or("PNG too large")?];
    let info = reader.next_frame(&mut buf).map_err(|e| format!("PNG: {e}"))?;
    buf.truncate(info.buffer_size());
    let (w, h) = (info.width, info.height);
    let (color, alpha): (Vec<u8>, Option<Vec<u8>>) = match info.color_type {
        png::ColorType::Grayscale => (buf, None),
        png::ColorType::GrayscaleAlpha => {
            (buf.chunks_exact(2).map(|p| p[0]).collect(), Some(buf.chunks_exact(2).map(|p| p[1]).collect()))
        }
        png::ColorType::Rgb => (buf, None),
        png::ColorType::Rgba => (
            buf.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect(),
            Some(buf.chunks_exact(4).map(|p| p[3]).collect()),
        ),
        png::ColorType::Indexed => return Err("PNG palette was not expanded".into()),
    };
    let gray = matches!(info.color_type, png::ColorType::Grayscale | png::ColorType::GrayscaleAlpha);
    let base = |cs: &str| {
        Dict::new()
            .with("Type", name("XObject"))
            .with("Subtype", name("Image"))
            .with("Width", w as i64)
            .with("Height", h as i64)
            .with("ColorSpace", name(cs))
            .with("BitsPerComponent", 8)
    };
    let mut d = base(if gray { "DeviceGray" } else { "DeviceRGB" });
    if let Some(a) = alpha.filter(|a| a.iter().any(|&v| v != 255)) {
        let sm = m.add(flate_stream(base("DeviceGray"), &a));
        d.set("SMask", Obj::Ref(sm));
    }
    let id = m.add(flate_stream(d, &color));
    Ok((id, w, h))
}

pub fn from_images(pages: &[Value]) -> Result<Model, String> {
    if pages.is_empty() {
        return Err("no images".into());
    }
    let mut m = empty_model();
    for (i, p) in pages.iter().enumerate() {
        let data = p.get("data").and_then(|d| d.as_str()).ok_or("pages[].data missing")?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|e| e.to_string())?;
        let kind = p.get("kind").and_then(|k| k.as_str()).unwrap_or("");
        let (img, iw, ih) = image_object(&mut m, &bytes, kind).map_err(|e| format!("image {i}: {e}"))?;
        let w = p.get("width").and_then(|v| v.as_f64()).unwrap_or(iw as f64).max(1.0);
        let h = p.get("height").and_then(|v| v.as_f64()).unwrap_or(ih as f64).max(1.0);
        let content = format!("q {} 0 0 {} 0 0 cm /Im0 Do Q\n", crate::obj::fmt_num(w), crate::obj::fmt_num(h));
        let cs = m.add(flate_stream(Dict::new(), content.as_bytes()));
        let page = m.add(
            Dict::new()
                .with("Type", name("Page"))
                .with("MediaBox", nums(&[0.0, 0.0, w, h]))
                .with("Resources", Dict::new().with("XObject", Dict::new().with("Im0", Obj::Ref(img))))
                .with("Contents", Obj::Ref(cs)),
        );
        m.pages.push(page);
    }
    m.sync_pages();
    Ok(m)
}

/// The pictures pages draw, each object once, with the first place it stands at.
pub fn list(m: &Model, pages: &[usize]) -> Vec<serde_json::Value> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for &p in pages {
        for mut v in crate::cstream::images(m, p).unwrap_or_default() {
            let Some(id) = object(m, p, v["name"].as_str().unwrap_or("")) else { continue };
            if seen.insert(id) {
                v["page"] = serde_json::json!(p);
                v["bytes"] = serde_json::json!(match m.get(id) {
                    Some(Obj::Stream(s)) => s.data.len(),
                    _ => 0,
                });
                out.push(v);
            }
        }
    }
    out
}

fn object(m: &Model, page: usize, name: &str) -> Option<u32> {
    let res = m.dict(*m.pages.get(page)?)?.get("Resources").and_then(|o| m.rdict(o))?;
    res.get("XObject").and_then(|o| m.rdict(o))?.get(name)?.as_ref_id()
}

/// `pdf.picture { page, name }`: a picture as it is stored (JPEG), else as a PNG.
pub fn file(m: &Model, v: &serde_json::Value) -> Result<(std::sync::Arc<Vec<u8>>, &'static str), String> {
    let p = crate::edit::usize_arg(v, "page")?;
    let nm = v.get("name").and_then(|x| x.as_str()).ok_or("name missing")?;
    let id = object(m, p, nm).ok_or_else(|| format!("no picture {nm} on the page"))?;
    if let Some(f) = crate::pixels::stored_file(m, id) {
        return Ok(f);
    }
    let res = m.dict(m.pages[p]).and_then(|d| d.get("Resources")).and_then(|o| m.rdict(o));
    let px = crate::pixels::decode(m, id, res).ok_or("the picture cannot be read")?;
    Ok((std::sync::Arc::new(px.png().ok_or("the picture cannot be written")?), "png"))
}
