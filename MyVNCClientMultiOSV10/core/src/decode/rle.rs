//! TRLE (16×16 tiles in the stream) and ZRLE (64×64 tiles inside one zlib stream): each tile is
//! raw, solid, a packed palette, plain run-length or palette run-length; TRLE can also reuse the
//! palette of the tile before.

use super::{bad, read_n, Block};
use crate::pixels::Pixels;
use std::io::{self, Read};

fn u8_of(rd: &mut impl Read) -> io::Result<u8> {
    let mut b = [0u8; 1];
    rd.read_exact(&mut b)?;
    Ok(b[0])
}

fn run_length(rd: &mut impl Read) -> io::Result<usize> {
    let mut n = 1usize;
    loop {
        let b = u8_of(rd)?;
        n += b as usize;
        if b != 255 {
            return Ok(n);
        }
        if n > 1 << 26 {
            return Err(bad("run too long"));
        }
    }
}

fn palette(rd: &mut impl Read, n: usize, px: &Pixels) -> io::Result<Vec<[u8; 4]>> {
    let cp = px.cpixel_len();
    let data = read_n(rd, n * cp)?;
    Ok(data.chunks_exact(cp).map(|c| px.cpixel(c)).collect())
}

/// Decodes a `w`×`h` rectangle of `tile`-sized tiles. `reuse` is TRLE's remembered palette.
pub fn decode(rd: &mut impl Read, w: usize, h: usize, tile: usize, px: &Pixels, mut reuse: Option<&mut Vec<[u8; 4]>>) -> io::Result<Block> {
    let mut block = Block::new(w, h);
    let cp = px.cpixel_len();
    let mut ty = 0;
    while ty < h {
        let th = tile.min(h - ty);
        let mut tx = 0;
        while tx < w {
            let tw = tile.min(w - tx);
            let sub = u8_of(rd)?;
            let trle = reuse.is_some();
            let pal: Vec<[u8; 4]> = match sub {
                0 => {
                    let data = read_n(rd, tw * th * cp)?;
                    for y in 0..th {
                        for x in 0..tw {
                            block.set(tx + x, ty + y, px.cpixel(&data[(y * tw + x) * cp..]));
                        }
                    }
                    tx += tile;
                    continue;
                }
                1 => {
                    let c = palette(rd, 1, px)?[0];
                    block.fill(tx, ty, tw, th, c);
                    if let Some(p) = reuse.as_deref_mut() {
                        *p = vec![c];
                    }
                    tx += tile;
                    continue;
                }
                2..=16 => palette(rd, sub as usize, px)?,
                127 if trle => reuse.as_deref().cloned().unwrap_or_default(),
                128 => {
                    let mut i = 0usize;
                    let total = tw * th;
                    while i < total {
                        let c = palette(rd, 1, px)?[0];
                        let n = run_length(rd)?;
                        for k in i..(i + n).min(total) {
                            block.set(tx + k % tw, ty + k / tw, c);
                        }
                        i += n;
                    }
                    tx += tile;
                    continue;
                }
                129 if trle => reuse.as_deref().cloned().unwrap_or_default(),
                130..=255 => palette(rd, sub as usize - 128, px)?,
                _ => return Err(bad(&format!("unknown tile type {sub}"))),
            };
            if pal.is_empty() {
                return Err(bad("tile palette missing"));
            }
            let packed = matches!(sub, 2..=16) || sub == 127;
            if packed {
                let bits = match pal.len() {
                    0..=2 => 1,
                    3..=4 => 2,
                    _ => 4,
                };
                let row_bytes = (tw * bits).div_ceil(8);
                let data = read_n(rd, row_bytes * th)?;
                let mask = (1u8 << bits) - 1;
                for y in 0..th {
                    for x in 0..tw {
                        let bit = x * bits;
                        let byte = data[y * row_bytes + bit / 8];
                        let index = (byte >> (8 - bits - bit % 8)) & mask;
                        block.set(tx + x, ty + y, pal[(index as usize).min(pal.len() - 1)]);
                    }
                }
            } else {
                let total = tw * th;
                let mut i = 0usize;
                while i < total {
                    let b = u8_of(rd)?;
                    let c = pal[((b & 0x7f) as usize).min(pal.len() - 1)];
                    let n = if b & 0x80 != 0 { run_length(rd)? } else { 1 };
                    for k in i..(i + n).min(total) {
                        block.set(tx + k % tw, ty + k / tw, c);
                    }
                    i += n;
                }
            }
            if let Some(p) = reuse.as_deref_mut() {
                *p = pal;
            }
            tx += tile;
        }
        ty += tile;
    }
    Ok(block)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::PixelFormat;

    #[test]
    fn tiles() {
        let px = Pixels::new(PixelFormat::rgb888());
        // A 4×1 rectangle: palette of two (packed, 1 bit), then plain RLE, then palette RLE.
        let data = [2u8, 0, 0, 255, 0, 255, 0, 0b0101_0000];
        let b = decode(&mut &data[..], 4, 1, 16, &px, None).unwrap();
        assert_eq!(&b.data[0..8], &[255, 0, 0, 255, 0, 255, 0, 255]);

        let data = [128u8, 0, 0, 255, 2, 0, 255, 0, 0];
        let b = decode(&mut &data[..], 4, 1, 16, &px, None).unwrap();
        assert_eq!(&b.data[8..12], &[255, 0, 0, 255]);
        assert_eq!(&b.data[12..16], &[0, 255, 0, 255]);

        let data = [130u8, 0, 0, 255, 0, 255, 0, 0x80, 1, 1, 0];
        let b = decode(&mut &data[..], 4, 1, 16, &px, None).unwrap();
        assert_eq!(&b.data[4..8], &[255, 0, 0, 255]);
        assert_eq!(&b.data[8..12], &[0, 255, 0, 255]);

        // TRLE: reuse the palette of the tile before.
        let mut keep = Vec::new();
        let data = [2u8, 0, 0, 255, 0, 255, 0, 0b1000_0000, 0, 127, 0b0100_0000];
        let b = decode(&mut &data[..], 18, 1, 16, &px, Some(&mut keep)).unwrap();
        assert_eq!(&b.data[0..4], &[0, 255, 0, 255]);
        assert_eq!(&b.data[16 * 4..16 * 4 + 4], &[255, 0, 0, 255]);
        assert_eq!(&b.data[17 * 4..17 * 4 + 4], &[0, 255, 0, 255]);
    }
}
