//! Rectangle encodings: Raw, RRE, CoRRE, Hextile, Zlib, Tight (with JPEG), ZRLE and TRLE.
//! Every encoder writes complete rectangles (header and data) and returns how many it wrote.

pub mod cursor;
pub mod hextile;
pub mod rle;
pub mod tight;

use crate::frame::{Frame, Translator};
use crate::proto::*;
use flate2::{Compress, Compression, FlushCompress};
use std::collections::HashMap;

/// What an encoder keeps between rectangles of one connection: zlib streams and the client's levels.
pub struct EncoderState {
    pub compress_level: u8,
    /// JPEG quality level 0–9 (QualityLevel pseudo-encoding); None = no JPEG.
    pub quality: Option<u8>,
    pub zlib: Option<Compress>,
    pub zrle: Option<Compress>,
    pub tight: [Option<Compress>; 4],
    /// Tight JPEG is allowed (the server setting), and the minimum rectangle area for it.
    pub allow_jpeg: bool,
}

impl Default for EncoderState {
    fn default() -> Self {
        EncoderState { compress_level: 6, quality: None, zlib: None, zrle: None, tight: [None, None, None, None], allow_jpeg: true }
    }
}

impl EncoderState {
    pub fn stream(slot: &mut Option<Compress>, level: u8) -> &mut Compress {
        slot.get_or_insert_with(|| Compress::new(Compression::new(level.min(9) as u32), true))
    }
}

/// Feeds `data` to a persistent zlib stream and ends with a sync flush (the receiver's inflater keeps its state).
pub fn deflate_sync(c: &mut Compress, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() / 2 + 64);
    let mut input = data;
    loop {
        if out.capacity() - out.len() < 256 {
            out.reserve(out.capacity().max(4096));
        }
        let before_in = c.total_in();
        let status = c.compress_vec(input, &mut out, FlushCompress::Sync).expect("zlib");
        let used = (c.total_in() - before_in) as usize;
        input = &input[used..];
        let _ = status;
        // Done when all input is in and the flush left room to spare (zlib wrote all it had).
        if input.is_empty() && out.capacity() - out.len() >= 256 {
            break;
        }
    }
    out
}

/// Encodes rectangle `r` of `frame` with `encoding`. Returns the number of rectangles written.
pub fn encode(encoding: i32, frame: &Frame, r: Rect, tr: &Translator, st: &mut EncoderState, out: &mut Vec<u8>) -> u32 {
    if r.is_empty() {
        return 0;
    }
    match encoding {
        ENC_RRE => rre(frame, r, tr, out, false),
        ENC_CORRE => {
            let mut n = 0;
            for part in split(r, 255, 255) {
                n += rre(frame, part, tr, out, true);
            }
            n
        }
        ENC_HEXTILE => {
            out.rect_header(r, ENC_HEXTILE);
            hextile::encode(frame, r, tr, out);
            1
        }
        ENC_ZLIB => {
            let mut raw_data = Vec::with_capacity(r.area() as usize * tr.bytes_per_pixel());
            for y in r.y as u32..r.bottom() {
                tr.put_row(frame.row(r.x as u32, y, r.w as u32), &mut raw_data);
            }
            let level = st.compress_level;
            let z = deflate_sync(EncoderState::stream(&mut st.zlib, level), &raw_data);
            out.rect_header(r, ENC_ZLIB);
            out.u32(z.len() as u32);
            out.extend_from_slice(&z);
            1
        }
        ENC_ZRLE => {
            let mut tiles = Vec::new();
            rle::encode(frame, r, tr, 64, &mut tiles);
            let level = st.compress_level;
            let z = deflate_sync(EncoderState::stream(&mut st.zrle, level), &tiles);
            out.rect_header(r, ENC_ZRLE);
            out.u32(z.len() as u32);
            out.extend_from_slice(&z);
            1
        }
        ENC_TRLE => {
            out.rect_header(r, ENC_TRLE);
            rle::encode(frame, r, tr, 16, out);
            1
        }
        ENC_TIGHT => tight::encode(frame, r, tr, st, out),
        _ => raw(frame, r, tr, out),
    }
}

pub fn raw(frame: &Frame, r: Rect, tr: &Translator, out: &mut Vec<u8>) -> u32 {
    out.rect_header(r, ENC_RAW);
    out.reserve(r.area() as usize * tr.bytes_per_pixel());
    for y in r.y as u32..r.bottom() {
        tr.put_row(frame.row(r.x as u32, y, r.w as u32), out);
    }
    1
}

/// Cuts `r` into pieces of at most `max_w` × `max_h`.
pub fn split(r: Rect, max_w: u16, max_h: u16) -> Vec<Rect> {
    let mut parts = Vec::new();
    let mut y = r.y as u32;
    while y < r.bottom() {
        let h = (r.bottom() - y).min(max_h as u32);
        let mut x = r.x as u32;
        while x < r.right() {
            let w = (r.right() - x).min(max_w as u32);
            parts.push(Rect::new(x as u16, y as u16, w as u16, h as u16));
            x += w;
        }
        y += h;
    }
    parts
}

/// The colour used most in `px` (the background of RRE, CoRRE and Hextile).
pub fn most_common(px: &[u32]) -> u32 {
    if px.is_empty() {
        return 0;
    }
    let mut counts: HashMap<u32, u32> = HashMap::new();
    // Large rectangles: a sample is enough to pick the background.
    let step = (px.len() / 4096).max(1);
    for p in px.iter().step_by(step) {
        *counts.entry(*p).or_default() += 1;
    }
    counts.into_iter().max_by_key(|(c, n)| (*n, *c)).map(|(c, _)| c).unwrap_or(px[0])
}

/// Single-colour sub-rectangles covering every pixel of `px` (w × h) that is not `bg`.
pub fn subrects(px: &[u32], w: usize, h: usize, bg: u32) -> Vec<(u32, u16, u16, u16, u16)> {
    let mut done = vec![false; w * h];
    let mut out = Vec::new();
    for y in 0..h {
        let mut x = 0;
        while x < w {
            let i = y * w + x;
            let c = px[i];
            if c == bg || done[i] {
                x += 1;
                continue;
            }
            let mut x1 = x + 1;
            while x1 < w && px[y * w + x1] == c && !done[y * w + x1] {
                x1 += 1;
            }
            let mut y1 = y + 1;
            'down: while y1 < h {
                for xx in x..x1 {
                    let j = y1 * w + xx;
                    if px[j] != c || done[j] {
                        break 'down;
                    }
                }
                y1 += 1;
            }
            for yy in y..y1 {
                for xx in x..x1 {
                    done[yy * w + xx] = true;
                }
            }
            out.push((c, x as u16, y as u16, (x1 - x) as u16, (y1 - y) as u16));
            x = x1;
        }
    }
    out
}

fn rre(frame: &Frame, r: Rect, tr: &Translator, out: &mut Vec<u8>, compact: bool) -> u32 {
    let px = frame.pixels(r);
    let bg = most_common(&px);
    let subs = subrects(&px, r.w as usize, r.h as usize, bg);
    out.rect_header(r, if compact { ENC_CORRE } else { ENC_RRE });
    out.u32(subs.len() as u32);
    tr.put(bg, out);
    for (c, x, y, w, h) in subs {
        tr.put(c, out);
        if compact {
            out.extend_from_slice(&[x as u8, y as u8, w as u8, h as u8]);
        } else {
            out.u16(x);
            out.u16(y);
            out.u16(w);
            out.u16(h);
        }
    }
    1
}
