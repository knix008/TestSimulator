//! The tile format shared by ZRLE (64×64 tiles, zlib around it) and TRLE (16×16 tiles, no zlib):
//! raw, solid, packed palette, plain RLE and palette RLE — the smallest is picked per tile.

use crate::frame::{Frame, Translator};
use crate::proto::Rect;

fn run_len_bytes(run: usize) -> usize {
    (run - 1) / 255 + 1
}

fn put_run(run: usize, out: &mut Vec<u8>) {
    let mut v = run - 1;
    while v >= 255 {
        out.push(255);
        v -= 255;
    }
    out.push(v as u8);
}

pub fn encode(frame: &Frame, r: Rect, tr: &Translator, tile: u16, out: &mut Vec<u8>) {
    for t in super::split(r, tile, tile) {
        let px = frame.pixels(t);
        encode_tile(&px, t.w as usize, t.h as usize, tr, out);
    }
}

pub fn encode_tile(px: &[u32], tw: usize, th: usize, tr: &Translator, out: &mut Vec<u8>) {
    let cp = tr.cpixel_len();
    let mut palette: Vec<u32> = Vec::new();
    for &p in px {
        if !palette.contains(&p) {
            palette.push(p);
            if palette.len() > 127 {
                break;
            }
        }
    }
    if palette.len() == 1 {
        out.push(1);
        tr.put_cpixel(palette[0], out);
        return;
    }
    // Runs in raster order (they go on across rows).
    let mut runs: Vec<(u32, usize)> = Vec::new();
    for &p in px {
        match runs.last_mut() {
            Some((c, n)) if *c == p => *n += 1,
            _ => runs.push((p, 1)),
        }
    }
    let n = px.len();
    let raw_size = n * cp;
    let plain_rle = runs.iter().map(|(_, k)| cp + run_len_bytes(*k)).sum::<usize>();
    let psize = palette.len();
    let usable_palette = psize <= 127;
    let bits = match psize {
        0..=2 => 1,
        3..=4 => 2,
        _ => 4,
    };
    let packed = if usable_palette && psize <= 16 { psize * cp + th * (tw * bits).div_ceil(8) } else { usize::MAX };
    let palette_rle = if usable_palette { psize * cp + runs.iter().map(|(_, k)| 1 + if *k > 1 { run_len_bytes(*k) } else { 0 }).sum::<usize>() } else { usize::MAX };
    let best = raw_size.min(plain_rle).min(packed).min(palette_rle);
    let index = |c: u32| palette.iter().position(|p| *p == c).unwrap_or(0) as u8;
    if best == raw_size {
        out.push(0);
        for &p in px {
            tr.put_cpixel(p, out);
        }
    } else if best == packed {
        out.push(psize as u8);
        for &p in &palette {
            tr.put_cpixel(p, out);
        }
        for row in px.chunks(tw) {
            let mut byte = 0u8;
            let mut used = 0;
            for &p in row {
                byte = (byte << bits) | index(p);
                used += bits;
                if used == 8 {
                    out.push(byte);
                    byte = 0;
                    used = 0;
                }
            }
            if used > 0 {
                out.push(byte << (8 - used));
            }
        }
    } else if best == palette_rle {
        out.push(128 + psize as u8);
        for &p in &palette {
            tr.put_cpixel(p, out);
        }
        for (c, k) in runs {
            if k == 1 {
                out.push(index(c));
            } else {
                out.push(index(c) | 128);
                put_run(k, out);
            }
        }
    } else {
        out.push(128);
        for (c, k) in runs {
            tr.put_cpixel(c, out);
            put_run(k, out);
        }
    }
}
