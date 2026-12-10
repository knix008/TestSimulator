//! Tight: solid fill, JPEG, or zlib-compressed data with the palette (2 colours as a bitmap,
//! up to 256 as indices) or copy filter, on four persistent zlib streams.

use super::{deflate_sync, EncoderState};
use crate::frame::{Frame, Translator};
use crate::proto::*;

pub const FILL: u8 = 0x80;
pub const JPEG: u8 = 0x90;
pub const EXPLICIT_FILTER: u8 = 0x40;
pub const FILTER_COPY: u8 = 0;
pub const FILTER_PALETTE: u8 = 1;
pub const MAX_WIDTH: u16 = 2048;
pub const MAX_AREA: u32 = 65536;
/// JPEG quality for the QualityLevel pseudo-encoding 0–9.
pub const JPEG_QUALITY: [u8; 10] = [20, 30, 40, 50, 60, 70, 75, 80, 88, 95];
/// Rectangles with more colours than this go to JPEG (when JPEG is on).
const JPEG_COLOURS: usize = 24;
const MIN_TO_COMPRESS: usize = 12;

pub fn compact_len(n: usize, out: &mut Vec<u8>) {
    let n = n as u32;
    out.push((n & 0x7f) as u8 | if n > 0x7f { 0x80 } else { 0 });
    if n > 0x7f {
        out.push(((n >> 7) & 0x7f) as u8 | if n > 0x3fff { 0x80 } else { 0 });
        if n > 0x3fff {
            out.push(((n >> 14) & 0xff) as u8);
        }
    }
}

/// Splits `r` to Tight's limits and encodes each piece.
pub fn encode(frame: &Frame, r: Rect, tr: &Translator, st: &mut EncoderState, out: &mut Vec<u8>) -> u32 {
    let w = r.w.min(MAX_WIDTH);
    let h = ((MAX_AREA / w as u32).max(1)).min(65535) as u16;
    let mut n = 0;
    for part in super::split(r, w, h) {
        encode_part(frame, part, tr, st, out);
        n += 1;
    }
    n
}

fn encode_part(frame: &Frame, r: Rect, tr: &Translator, st: &mut EncoderState, out: &mut Vec<u8>) {
    let px = frame.pixels(r);
    let mut palette: Vec<u32> = Vec::new();
    for &p in &px {
        if !palette.contains(&p) {
            palette.push(p);
            if palette.len() > 256 {
                break;
            }
        }
    }
    out.rect_header(r, ENC_TIGHT);
    if palette.len() == 1 {
        out.push(FILL);
        tr.put_tpixel(palette[0], out);
        return;
    }
    let jpeg_ok = st.allow_jpeg && st.quality.is_some() && tr.pf.bpp == 32 && tr.pf.true_color && r.w >= 8 && r.h >= 8;
    if jpeg_ok && palette.len() > JPEG_COLOURS {
        if let Some(data) = jpeg(&px, r.w, r.h, JPEG_QUALITY[st.quality.unwrap_or(6).min(9) as usize]) {
            out.push(JPEG);
            compact_len(data.len(), out);
            out.extend_from_slice(&data);
            return;
        }
    }
    let level = st.compress_level;
    if palette.len() == 2 {
        // Mono: a bitmap, bit set = second colour.
        let stream = 1usize;
        out.push(((stream as u8) << 4) | EXPLICIT_FILTER);
        out.push(FILTER_PALETTE);
        out.push(1);
        tr.put_tpixel(palette[0], out);
        tr.put_tpixel(palette[1], out);
        let mut data = Vec::with_capacity(r.h as usize * (r.w as usize).div_ceil(8));
        for row in px.chunks(r.w as usize) {
            let mut byte = 0u8;
            let mut used = 0;
            for &p in row {
                byte = (byte << 1) | (p == palette[1]) as u8;
                used += 1;
                if used == 8 {
                    data.push(byte);
                    byte = 0;
                    used = 0;
                }
            }
            if used > 0 {
                data.push(byte << (8 - used));
            }
        }
        put_data(&data, &mut st.tight[stream], level, out);
    } else if palette.len() <= 256 && (palette.len() <= JPEG_COLOURS || !jpeg_ok) {
        let stream = 2usize;
        out.push(((stream as u8) << 4) | EXPLICIT_FILTER);
        out.push(FILTER_PALETTE);
        out.push((palette.len() - 1) as u8);
        for &c in &palette {
            tr.put_tpixel(c, out);
        }
        let mut lookup = std::collections::HashMap::with_capacity(palette.len());
        for (i, c) in palette.iter().enumerate() {
            lookup.insert(*c, i as u8);
        }
        let data: Vec<u8> = px.iter().map(|p| lookup[p]).collect();
        put_data(&data, &mut st.tight[stream], level, out);
    } else {
        let stream = 0usize;
        out.push((stream as u8) << 4);
        let mut data = Vec::with_capacity(px.len() * tr.tpixel_len());
        for &p in &px {
            tr.put_tpixel(p, &mut data);
        }
        put_data(&data, &mut st.tight[stream], level, out);
    }
}

fn put_data(data: &[u8], stream: &mut Option<flate2::Compress>, level: u8, out: &mut Vec<u8>) {
    if data.len() < MIN_TO_COMPRESS {
        out.extend_from_slice(data);
        return;
    }
    let z = deflate_sync(EncoderState::stream(stream, level.max(1)), data);
    compact_len(z.len(), out);
    out.extend_from_slice(&z);
}

pub fn jpeg(px: &[u32], w: u16, h: u16, quality: u8) -> Option<Vec<u8>> {
    let mut rgb = Vec::with_capacity(px.len() * 3);
    for &p in px {
        rgb.extend_from_slice(&[(p >> 16) as u8, (p >> 8) as u8, p as u8]);
    }
    let mut out = Vec::new();
    let mut encoder = jpeg_encoder::Encoder::new(&mut out, quality);
    if quality < 80 {
        encoder.set_sampling_factor(jpeg_encoder::SamplingFactor::F_2_2);
    }
    encoder.encode(&rgb, w, h, jpeg_encoder::ColorType::Rgb).ok()?;
    Some(out)
}

/// A whole frame (or a thumbnail of it) as JPEG: the admin window's live preview.
pub fn frame_jpeg(frame: &Frame, quality: u8) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let encoder = jpeg_encoder::Encoder::new(&mut out, quality);
    let mut rgb = Vec::with_capacity((frame.width * frame.height * 3) as usize);
    for px in frame.data.chunks_exact(4) {
        rgb.extend_from_slice(&[px[2], px[1], px[0]]);
    }
    encoder.encode(&rgb, frame.width.min(65535) as u16, frame.height.min(65535) as u16, jpeg_encoder::ColorType::Rgb).ok()?;
    Some(out)
}
