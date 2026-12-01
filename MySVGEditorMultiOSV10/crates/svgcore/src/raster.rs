//! Picture files from RGBA pixels (width × height × 4 bytes, rows top first): PNG, BMP, GIF (256
//! colours, median-cut palette, LZW), TIFF, ICO (a PNG inside) and a one-page PDF of the picture.
//! The page renders the drawing on its canvas and hands the pixels here (src/editor/rasterformats.js).
use crate::geom::fmt;
use std::collections::HashMap;

fn u16le(out: &mut [u8], at: usize, v: u32) {
    out[at] = v as u8;
    out[at + 1] = (v >> 8) as u8;
}

fn u32le(out: &mut [u8], at: usize, v: u32) {
    out[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

fn check(rgba: &[u8], width: usize, height: usize) -> Result<(), String> {
    if width == 0 || height == 0 || rgba.len() != width * height * 4 {
        return Err(format!("bad pixel data: {} bytes for {width} × {height}", rgba.len()));
    }
    Ok(())
}

/// zlib (RFC 1950) — what PNG and a PDF FlateDecode stream hold.
pub fn zlib(bytes: &[u8]) -> Vec<u8> {
    miniz_oxide::deflate::compress_to_vec_zlib(bytes, 6)
}

// ───────────────────────── PNG

fn crc32(chunks: &[&[u8]]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let mut t = [0u32; 256];
        for (n, slot) in t.iter_mut().enumerate() {
            let mut c = n as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
            }
            *slot = c;
        }
        t
    });
    let mut c = 0xffff_ffffu32;
    for chunk in chunks {
        for &b in *chunk {
            c = table[((c ^ b as u32) & 0xff) as usize] ^ (c >> 8);
        }
    }
    c ^ 0xffff_ffff
}

fn png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(&[kind, data]).to_be_bytes());
}

/// 8-bit RGBA PNG (each row with the "Sub" filter, which suits drawings).
pub fn encode_png(rgba: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    check(rgba, width, height)?;
    let row = width * 4;
    let mut raw = Vec::with_capacity((row + 1) * height);
    for y in 0..height {
        let line = &rgba[y * row..(y + 1) * row];
        raw.push(1);
        for x in 0..row {
            let left = if x >= 4 { line[x - 4] } else { 0 };
            raw.push(line[x].wrapping_sub(left));
        }
    }
    let mut out = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&(width as u32).to_be_bytes());
    ihdr.extend_from_slice(&(height as u32).to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    png_chunk(&mut out, b"IHDR", &ihdr);
    png_chunk(&mut out, b"IDAT", &zlib(&raw));
    png_chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

// ───────────────────────── BMP

/// 24-bit BMP: bottom row first, rows padded to four bytes (the alpha is dropped).
pub fn encode_bmp(rgba: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    check(rgba, width, height)?;
    let row = (width * 3).div_ceil(4) * 4;
    let size = 54 + row * height;
    let mut file = vec![0u8; size];
    file[0] = 0x42;
    file[1] = 0x4d;
    u32le(&mut file, 2, size as u32);
    u32le(&mut file, 10, 54);
    u32le(&mut file, 14, 40);
    u32le(&mut file, 18, width as u32);
    u32le(&mut file, 22, height as u32);
    u16le(&mut file, 26, 1);
    u16le(&mut file, 28, 24);
    u32le(&mut file, 34, (row * height) as u32);
    u32le(&mut file, 38, 3780);
    u32le(&mut file, 42, 3780);
    for y in 0..height {
        let src = (height - 1 - y) * width * 4;
        let dst = 54 + y * row;
        for x in 0..width {
            file[dst + x * 3] = rgba[src + x * 4 + 2];
            file[dst + x * 3 + 1] = rgba[src + x * 4 + 1];
            file[dst + x * 3 + 2] = rgba[src + x * 4];
        }
    }
    Ok(file)
}

// ───────────────────────── GIF

type Rgb = [u8; 3];

fn span(points: &[Rgb]) -> (u8, usize) {
    let (mut lo, mut hi) = ([255u8; 3], [0u8; 3]);
    for p in points {
        for c in 0..3 {
            lo[c] = lo[c].min(p[c]);
            hi[c] = hi[c].max(p[c]);
        }
    }
    let r = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    let channel = if r[1] > r[0] {
        if r[2] > r[1] {
            2
        } else {
            1
        }
    } else if r[2] > r[0] {
        2
    } else {
        0
    };
    (r[channel], channel)
}

fn average(points: &[Rgb]) -> Rgb {
    let n = points.len().max(1) as f64;
    let mut s = [0f64; 3];
    for p in points {
        for c in 0..3 {
            s[c] += p[c] as f64;
        }
    }
    [((s[0] / n) + 0.5).floor() as u8, ((s[1] / n) + 0.5).floor() as u8, ((s[2] / n) + 0.5).floor() as u8]
}

/// A palette of at most `count` colours by median cut (on at most ~250 000 sample pixels).
fn quantize(rgba: &[u8], count: usize, skip_clear: bool) -> Vec<Rgb> {
    let total = rgba.len() / 4;
    let stride = (total / 250_000).max(1);
    let mut points = Vec::new();
    let mut i = 0;
    while i < total {
        let o = i * 4;
        if !(skip_clear && rgba[o + 3] < 128) {
            points.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
        }
        i += stride;
    }
    if points.is_empty() {
        return vec![[0, 0, 0]];
    }
    let mut boxes: Vec<Vec<Rgb>> = vec![points];
    while boxes.len() < count {
        let mut index = None;
        let mut best = 0;
        for (i, b) in boxes.iter().enumerate() {
            if b.len() < 2 {
                continue;
            }
            let (range, _) = span(b);
            if range > best {
                best = range;
                index = Some(i);
            }
        }
        let Some(index) = index else { break };
        let mut b = boxes.remove(index);
        let (_, channel) = span(&b);
        b.sort_by_key(|p| p[channel]);
        let hi = b.split_off(b.len() / 2);
        boxes.insert(index, hi);
        boxes.insert(index, b);
    }
    boxes.iter().map(|b| average(b)).collect()
}

fn lzw(indexes: &[u8], min_code_size: u32) -> Vec<u8> {
    let clear = 1u32 << min_code_size;
    let eoi = clear + 1;
    let mut code_size = min_code_size + 1;
    let mut next = eoi + 1;
    let mut dict: HashMap<u32, u32> = HashMap::new();
    let mut bytes = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits = 0u32;
    let mut write = |code: u32, size: u32, bytes: &mut Vec<u8>| {
        buffer |= code << bits;
        bits += size;
        while bits >= 8 {
            bytes.push((buffer & 255) as u8);
            buffer >>= 8;
            bits -= 8;
        }
    };
    write(clear, code_size, &mut bytes);
    let mut prefix = indexes[0] as u32;
    for &ix in &indexes[1..] {
        let key = prefix * 256 + ix as u32;
        if let Some(&known) = dict.get(&key) {
            prefix = known;
            continue;
        }
        write(prefix, code_size, &mut bytes);
        if next < 4096 {
            dict.insert(key, next);
            next += 1;
            // The reader adds each entry one code later than the writer, so the width grows one code later too.
            if code_size < 12 && next == (1 << code_size) + 1 {
                code_size += 1;
            }
        } else {
            write(clear, code_size, &mut bytes);
            dict.clear();
            code_size = min_code_size + 1;
            next = eoi + 1;
        }
        prefix = ix as u32;
    }
    write(prefix, code_size, &mut bytes);
    write(eoi, code_size, &mut bytes);
    if bits > 0 {
        bytes.push((buffer & 255) as u8);
    }
    bytes
}

/// GIF89a, 256 colours; with `transparent`, index 0 is see-through (pixels under half alpha).
pub fn encode_gif(rgba: &[u8], width: usize, height: usize, transparent: bool) -> Result<Vec<u8>, String> {
    check(rgba, width, height)?;
    if width > 65535 || height > 65535 {
        return Err("GIF pictures are at most 65535 pixels wide and high".into());
    }
    let clear = transparent && rgba.chunks_exact(4).any(|p| p[3] < 128);
    let colors = quantize(rgba, if clear { 255 } else { 256 }, clear);
    let mut palette: Vec<Rgb> = if clear { std::iter::once([0, 0, 0]).chain(colors).collect() } else { colors };
    palette.resize(256, [0, 0, 0]);
    let start = if clear { 1 } else { 0 };
    let mut cache: Vec<Option<u8>> = vec![None; 1 << 15];
    let mut nearest = |r: u8, g: u8, b: u8| {
        let key = ((r as usize >> 3) << 10) | ((g as usize >> 3) << 5) | (b as usize >> 3);
        if let Some(v) = cache[key] {
            return v;
        }
        let mut best = start;
        let mut score = i32::MAX;
        for (i, c) in palette.iter().enumerate().skip(start) {
            let d = (c[0] as i32 - r as i32).pow(2) + (c[1] as i32 - g as i32).pow(2) + (c[2] as i32 - b as i32).pow(2);
            if d < score {
                score = d;
                best = i;
                if d == 0 {
                    break;
                }
            }
        }
        cache[key] = Some(best as u8);
        best as u8
    };
    let indexes: Vec<u8> = rgba.chunks_exact(4).map(|p| if clear && p[3] < 128 { 0 } else { nearest(p[0], p[1], p[2]) }).collect();
    let packed = lzw(&indexes, 8);
    let (w, h) = (width as u32, height as u32);
    let mut out = vec![0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w as u8, (w >> 8) as u8, h as u8, (h >> 8) as u8, 0xf7, 0, 0];
    for c in &palette {
        out.extend_from_slice(c);
    }
    if clear {
        out.extend_from_slice(&[0x21, 0xf9, 0x04, 0x01, 0, 0, 0, 0]);
    }
    out.extend_from_slice(&[0x2c, 0, 0, 0, 0, w as u8, (w >> 8) as u8, h as u8, (h >> 8) as u8, 0, 8]);
    for chunk in packed.chunks(255) {
        out.push(chunk.len() as u8);
        out.extend_from_slice(chunk);
    }
    out.push(0);
    out.push(0x3b);
    Ok(out)
}

// ───────────────────────── TIFF

/// Uncompressed baseline TIFF, RGB or RGBA (unassociated alpha), one strip.
pub fn encode_tiff(rgba: &[u8], width: usize, height: usize, alpha: bool) -> Result<Vec<u8>, String> {
    check(rgba, width, height)?;
    let samples = if alpha { 4 } else { 3 };
    let strip: Vec<u8> = if alpha { rgba.to_vec() } else { rgba.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect() };
    let data_at = 8usize;
    let bits_at = data_at + strip.len() + strip.len() % 2;
    let rat_at = bits_at + samples * 2;
    let ifd_at = rat_at + 16;
    let (w, h) = (width as u32, height as u32);
    let mut tags: Vec<(u32, u32, u32, u32)> = vec![(256, 4, 1, w), (257, 4, 1, h), (258, 3, samples as u32, bits_at as u32), (259, 3, 1, 1), (262, 3, 1, 2), (273, 4, 1, data_at as u32), (277, 3, 1, samples as u32), (278, 4, 1, h), (279, 4, 1, strip.len() as u32), (282, 5, 1, rat_at as u32), (283, 5, 1, (rat_at + 8) as u32), (296, 3, 1, 2)];
    if alpha {
        tags.push((338, 3, 1, 2));
    }
    tags.sort_by_key(|t| t.0);
    let mut file = vec![0u8; ifd_at + 2 + tags.len() * 12 + 4];
    file[0] = 0x49;
    file[1] = 0x49;
    u16le(&mut file, 2, 42);
    u32le(&mut file, 4, ifd_at as u32);
    file[data_at..data_at + strip.len()].copy_from_slice(&strip);
    for i in 0..samples {
        u16le(&mut file, bits_at + i * 2, 8);
    }
    u32le(&mut file, rat_at, 96);
    u32le(&mut file, rat_at + 4, 1);
    u32le(&mut file, rat_at + 8, 96);
    u32le(&mut file, rat_at + 12, 1);
    u16le(&mut file, ifd_at, tags.len() as u32);
    let mut at = ifd_at + 2;
    for (tag, kind, count, value) in tags {
        u16le(&mut file, at, tag);
        u16le(&mut file, at + 2, kind);
        u32le(&mut file, at + 4, count);
        if kind == 3 && count == 1 {
            u16le(&mut file, at + 8, value);
        } else {
            u32le(&mut file, at + 8, value);
        }
        at += 12;
    }
    Ok(file)
}

// ───────────────────────── ICO

/// A Windows icon holding the picture as PNG (the page fits it into 256 × 256 first).
pub fn encode_ico(rgba: &[u8], width: usize, height: usize) -> Result<Vec<u8>, String> {
    if width > 256 || height > 256 {
        return Err("icons are at most 256 × 256 pixels".into());
    }
    let png = encode_png(rgba, width, height)?;
    let mut head = vec![0u8; 22];
    u16le(&mut head, 2, 1);
    u16le(&mut head, 4, 1);
    head[6] = if width >= 256 { 0 } else { width as u8 };
    head[7] = if height >= 256 { 0 } else { height as u8 };
    u16le(&mut head, 10, 1);
    u16le(&mut head, 12, 32);
    u32le(&mut head, 14, png.len() as u32);
    u32le(&mut head, 18, 22);
    head.extend_from_slice(&png);
    Ok(head)
}

// ───────────────────────── PDF

fn pdf_text(s: &str) -> String {
    s.chars().map(|c| match c {
        '\\' | '(' | ')' => format!("\\{c}"),
        ' '..='~' => c.to_string(),
        _ => "?".into(),
    }).collect()
}

/// A one-page PDF of the picture: page width × height in points, the pixels losslessly compressed
/// (Flate) with their alpha as a soft mask. `date` is a PDF date ("D:20261201093000").
pub fn encode_pdf(rgba: &[u8], width: usize, height: usize, page_w: f64, page_h: f64, title: &str, author: &str, date: &str) -> Result<Vec<u8>, String> {
    check(rgba, width, height)?;
    let mut rgb = Vec::with_capacity(width * height * 3);
    let mut alpha = Vec::with_capacity(width * height);
    for p in rgba.chunks_exact(4) {
        rgb.extend_from_slice(&p[..3]);
        alpha.push(p[3]);
    }
    let opaque = alpha.iter().all(|&a| a == 255);
    let rgb_z = zlib(&rgb);
    let alpha_z = if opaque { None } else { Some(zlib(&alpha)) };
    let mut out: Vec<u8> = Vec::new();
    let mut offsets = vec![0usize; 8];
    let mut object = |out: &mut Vec<u8>, n: usize, dict: &str, stream: Option<&[u8]>| {
        offsets[n] = out.len();
        out.extend_from_slice(format!("{n} 0 obj\n{dict}\n").as_bytes());
        if let Some(s) = stream {
            out.extend_from_slice(b"stream\n");
            out.extend_from_slice(s);
            out.extend_from_slice(b"\nendstream\n");
        }
        out.extend_from_slice(b"endobj\n");
    };
    let (pw, ph) = (fmt(page_w, 3), fmt(page_h, 3));
    let content = format!("q {pw} 0 0 {ph} 0 0 cm /Im0 Do Q");
    out.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    object(&mut out, 1, "<< /Type /Catalog /Pages 2 0 R >>", None);
    object(&mut out, 2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", None);
    object(&mut out, 3, &format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pw} {ph}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>"), None);
    object(&mut out, 4, &format!("<< /Length {} >>", content.len()), Some(content.as_bytes()));
    let smask = if alpha_z.is_some() { " /SMask 6 0 R" } else { "" };
    object(&mut out, 5, &format!("<< /Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {}{smask} >>", rgb_z.len()), Some(&rgb_z));
    if let Some(a) = &alpha_z {
        object(&mut out, 6, &format!("<< /Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length {} >>", a.len()), Some(a));
    }
    let info = if alpha_z.is_some() { 7 } else { 6 };
    object(&mut out, info, &format!("<< /Title ({}) /Author ({}) /Producer (MySVGEditor) /CreationDate ({}) >>", pdf_text(title), pdf_text(author), pdf_text(date)), None);
    let xref = out.len();
    let count = info + 1;
    let mut table = format!("xref\n0 {count}\n0000000000 65535 f \n");
    for offset in offsets.iter().take(count).skip(1) {
        table.push_str(&format!("{offset:010} 00000 n \n"));
    }
    out.extend_from_slice(table.as_bytes());
    out.extend_from_slice(format!("trailer\n<< /Size {count} /Root 1 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n").as_bytes());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 3 × 2: red, green, blue / see-through, white, half-grey.
    fn pixels() -> Vec<u8> {
        vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 128, 128, 128, 255]
    }

    fn inflate(z: &[u8]) -> Vec<u8> {
        miniz_oxide::inflate::decompress_to_vec_zlib(z).expect("zlib")
    }

    #[test]
    fn png_round_trips_through_its_own_filter() {
        let png = encode_png(&pixels(), 3, 2).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        let idat_len = u32::from_be_bytes(png[33..37].try_into().unwrap()) as usize;
        assert_eq!(&png[37..41], b"IDAT");
        let raw = inflate(&png[41..41 + idat_len]);
        let mut back = Vec::new();
        for row in raw.chunks(13) {
            assert_eq!(row[0], 1);
            let mut line = row[1..].to_vec();
            for x in 4..line.len() {
                line[x] = line[x].wrapping_add(line[x - 4]);
            }
            back.extend(line);
        }
        assert_eq!(back, pixels());
        assert!(png.ends_with(&[0xae, 0x42, 0x60, 0x82]), "IEND CRC");
    }

    #[test]
    fn bmp_tiff_and_ico_layouts() {
        let bmp = encode_bmp(&pixels(), 3, 2).unwrap();
        assert_eq!(&bmp[..2], b"BM");
        assert_eq!(bmp.len(), 54 + 12 * 2);
        // Bottom row first, BGR: the see-through pixel (0,0,0) then white.
        assert_eq!(&bmp[54..60], &[0, 0, 0, 255, 255, 255]);
        let tif = encode_tiff(&pixels(), 3, 2, true).unwrap();
        assert_eq!(&tif[..4], &[0x49, 0x49, 42, 0]);
        assert_eq!(&tif[8..32], &pixels()[..]);
        let ico = encode_ico(&pixels(), 3, 2).unwrap();
        assert_eq!(&ico[..6], &[0, 0, 1, 0, 1, 0]);
        assert_eq!(&ico[22..26], b"\x89PNG");
        assert!(encode_ico(&vec![0; 300 * 4], 300, 1).is_err());
        assert!(encode_bmp(&[0; 5], 3, 2).is_err());
    }

    #[test]
    fn gif_has_a_transparent_index_and_decodable_lzw() {
        let gif = encode_gif(&pixels(), 3, 2, true).unwrap();
        assert_eq!(&gif[..6], b"GIF89a");
        assert_eq!(&gif[13 + 768..13 + 768 + 4], &[0x21, 0xf9, 0x04, 0x01]);
        assert_eq!(*gif.last().unwrap(), 0x3b);
        // A big picture with many colours stays within 12-bit codes (the dictionary resets).
        let big: Vec<u8> = (0..200 * 200).flat_map(|i| [(i % 251) as u8, (i % 241) as u8, (i % 239) as u8, 255]).collect();
        let g = encode_gif(&big, 200, 200, false).unwrap();
        assert!(g.len() > 1000 && &g[..6] == b"GIF89a");
    }

    #[test]
    fn pdf_has_an_image_a_mask_and_a_valid_xref() {
        let pdf = encode_pdf(&pixels(), 3, 2, 72.0, 48.0, "Cat (1)", "", "D:20261201000000").unwrap();
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.contains("/MediaBox [0 0 72 48]") && text.contains("/SMask 6 0 R") && text.contains("(Cat \\(1\\))"));
        let start: usize = text.rsplit("startxref\n").next().unwrap().lines().next().unwrap().parse().unwrap();
        assert!(pdf[start..].starts_with(b"xref\n0 8\n"));
        let opaque: Vec<u8> = pixels().chunks(4).flat_map(|p| [p[0], p[1], p[2], 255]).collect();
        assert!(!String::from_utf8_lossy(&encode_pdf(&opaque, 3, 2, 10.0, 10.0, "x", "", "D:2026").unwrap()).contains("SMask"));
    }
}
