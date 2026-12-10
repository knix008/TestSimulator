//! Tight: solid fill, JPEG, or (zlib-compressed) data through the copy, palette or gradient
//! filter, on four zlib streams the server can reset. TightPNG's PNG pieces are read too.

use super::{bad, read_n, Block};
use crate::framebuffer::Framebuffer;
use crate::pixels::Pixels;
use crate::proto::Rect;
use flate2::Decompress;
use std::io::{self, Read};
use std::sync::Mutex;

const FILL: u8 = 0x08;
const JPEG: u8 = 0x09;
const PNG: u8 = 0x0A;
const EXPLICIT_FILTER: u8 = 0x04;
const FILTER_COPY: u8 = 0;
const FILTER_PALETTE: u8 = 1;
const FILTER_GRADIENT: u8 = 2;
const MIN_TO_COMPRESS: usize = 12;

fn u8_of(rd: &mut impl Read) -> io::Result<u8> {
    let mut b = [0u8; 1];
    rd.read_exact(&mut b)?;
    Ok(b[0])
}

pub fn compact_len(rd: &mut impl Read) -> io::Result<usize> {
    let a = u8_of(rd)? as usize;
    let mut n = a & 0x7f;
    if a & 0x80 != 0 {
        let b = u8_of(rd)? as usize;
        n |= (b & 0x7f) << 7;
        if b & 0x80 != 0 {
            n |= (u8_of(rd)? as usize) << 14;
        }
    }
    Ok(n)
}

fn data(rd: &mut impl Read, len: usize, stream: &mut Decompress) -> io::Result<Vec<u8>> {
    if len < MIN_TO_COMPRESS {
        return read_n(rd, len);
    }
    let z = compact_len(rd)?;
    let input = read_n(rd, z)?;
    crate::util::inflate(stream, &input, Some(len))
}

fn picture(bytes: &[u8], w: usize, h: usize) -> io::Result<Block> {
    let mut d = jpeg_decoder::Decoder::new(bytes);
    let pixels = d.decode().map_err(|e| bad(&format!("JPEG: {e}")))?;
    let info = d.info().ok_or_else(|| bad("JPEG without a header"))?;
    let mut block = Block::new(w, h);
    let (iw, ih) = (info.width as usize, info.height as usize);
    for y in 0..h.min(ih) {
        for x in 0..w.min(iw) {
            let i = y * iw + x;
            let c = match info.pixel_format {
                jpeg_decoder::PixelFormat::L8 => [pixels[i]; 3],
                jpeg_decoder::PixelFormat::L16 => [pixels[i * 2]; 3],
                jpeg_decoder::PixelFormat::RGB24 => [pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]],
                jpeg_decoder::PixelFormat::CMYK32 => {
                    let k = pixels[i * 4 + 3] as u32;
                    let f = |c: u8| (c as u32 * k / 255) as u8;
                    [f(pixels[i * 4]), f(pixels[i * 4 + 1]), f(pixels[i * 4 + 2])]
                }
            };
            block.set(x, y, [c[0], c[1], c[2], 255]);
        }
    }
    Ok(block)
}

fn png_picture(bytes: &[u8], w: usize, h: usize) -> io::Result<Block> {
    let mut decoder = png::Decoder::new(bytes);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|e| bad(&format!("PNG: {e}")))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).map_err(|e| bad(&format!("PNG: {e}")))?;
    let channels = info.color_type.samples();
    let mut block = Block::new(w, h);
    for y in 0..h.min(info.height as usize) {
        for x in 0..w.min(info.width as usize) {
            let i = y * info.line_size + x * channels;
            let c = match channels {
                1 => [buf[i], buf[i], buf[i], 255],
                2 => [buf[i], buf[i], buf[i], 255],
                3 => [buf[i], buf[i + 1], buf[i + 2], 255],
                _ => [buf[i], buf[i + 1], buf[i + 2], 255],
            };
            block.set(x, y, c);
        }
    }
    Ok(block)
}

pub fn decode(rd: &mut impl Read, r: Rect, px: &Pixels, streams: &mut [Decompress; 4], fb: &Mutex<Framebuffer>) -> io::Result<()> {
    let (w, h) = (r.w as usize, r.h as usize);
    let control = u8_of(rd)?;
    for (i, s) in streams.iter_mut().enumerate() {
        if control & (1 << i) != 0 {
            *s = Decompress::new(true);
        }
    }
    let kind = control >> 4;
    let tp = px.tpixel_len();
    if kind == FILL {
        let c = px.tpixel(&read_n(rd, tp)?);
        fb.lock().unwrap().fill(r, c);
        return Ok(());
    }
    if kind == JPEG || kind == PNG {
        let len = compact_len(rd)?;
        let bytes = read_n(rd, len)?;
        let block = if kind == JPEG { picture(&bytes, w, h)? } else { png_picture(&bytes, w, h)? };
        fb.lock().unwrap().put(r, &block.data);
        return Ok(());
    }
    if kind > 7 {
        return Err(bad("unknown Tight compression"));
    }
    let stream = (kind & 3) as usize;
    let filter = if kind & EXPLICIT_FILTER != 0 { u8_of(rd)? } else { FILTER_COPY };
    let mut block = Block::new(w, h);
    match filter {
        FILTER_COPY => {
            let raw = data(rd, w * h * tp, &mut streams[stream])?;
            for (i, c) in raw.chunks_exact(tp).enumerate() {
                let p = px.tpixel(c);
                block.data[i * 4..i * 4 + 4].copy_from_slice(&p);
            }
        }
        FILTER_PALETTE => {
            let n = u8_of(rd)? as usize + 1;
            let colours: Vec<[u8; 4]> = read_n(rd, n * tp)?.chunks_exact(tp).map(|c| px.tpixel(c)).collect();
            if n == 2 {
                let row = w.div_ceil(8);
                let bits = data(rd, row * h, &mut streams[stream])?;
                for y in 0..h {
                    for x in 0..w {
                        let on = bits[y * row + x / 8] & (0x80 >> (x % 8)) != 0;
                        block.set(x, y, colours[on as usize]);
                    }
                }
            } else {
                let idx = data(rd, w * h, &mut streams[stream])?;
                for (i, &k) in idx.iter().enumerate() {
                    let c = colours[(k as usize).min(n - 1)];
                    block.data[i * 4..i * 4 + 4].copy_from_slice(&c);
                }
            }
        }
        FILTER_GRADIENT => {
            if !px.tight_rgb24() {
                return Err(bad("the gradient filter needs 24-bit colour"));
            }
            let raw = data(rd, w * h * 3, &mut streams[stream])?;
            // Each value is the difference from left + above − above-left (cut to 0–255).
            let mut prev = vec![0i32; w * 3];
            let mut this = vec![0i32; w * 3];
            for y in 0..h {
                for x in 0..w {
                    for c in 0..3 {
                        let left = if x > 0 { this[(x - 1) * 3 + c] } else { 0 };
                        let up = prev[x * 3 + c];
                        let ul = if x > 0 { prev[(x - 1) * 3 + c] } else { 0 };
                        let predicted = (left + up - ul).clamp(0, 255);
                        this[x * 3 + c] = (predicted + raw[(y * w + x) * 3 + c] as i32) & 0xff;
                    }
                    block.set(x, y, [this[x * 3] as u8, this[x * 3 + 1] as u8, this[x * 3 + 2] as u8, 255]);
                }
                std::mem::swap(&mut prev, &mut this);
            }
        }
        _ => return Err(bad("unknown Tight filter")),
    }
    fb.lock().unwrap().put(r, &block.data);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::PixelFormat;

    #[test]
    fn fill_palette_gradient() {
        let px = Pixels::new(PixelFormat::rgb888());
        let fb = Mutex::new(Framebuffer::new(8, 8));
        let mut streams: [Decompress; 4] = std::array::from_fn(|_| Decompress::new(true));
        decode(&mut &[0x80u8, 1, 2, 3][..], Rect::new(0, 0, 2, 2), &px, &mut streams, &fb).unwrap();
        assert_eq!(&fb.lock().unwrap().data[0..4], &[1, 2, 3, 255]);
        // Mono palette, 2×1: data is one byte (uncompressed, under 12).
        decode(&mut &[0x40u8 | 0x10, 1, 1, 9, 9, 9, 7, 7, 7, 0b0100_0000][..], Rect::new(0, 0, 2, 1), &px, &mut streams, &fb).unwrap();
        assert_eq!(&fb.lock().unwrap().data[4..8], &[7, 7, 7, 255]);
        // Gradient 2×1: 10, then +5 on top of left (10) → 15.
        decode(&mut &[0x40u8, 2, 10, 10, 10, 5, 5, 5][..], Rect::new(0, 0, 2, 1), &px, &mut streams, &fb).unwrap();
        assert_eq!(&fb.lock().unwrap().data[4..8], &[15, 15, 15, 255]);
    }

    #[test]
    fn compact_lengths() {
        assert_eq!(compact_len(&mut &[0x10u8][..]).unwrap(), 0x10);
        assert_eq!(compact_len(&mut &[0x81u8, 0x01][..]).unwrap(), 129);
        assert_eq!(compact_len(&mut &[0xffu8, 0xff, 0x01][..]).unwrap(), 0x7fff | (1 << 14));
    }
}
