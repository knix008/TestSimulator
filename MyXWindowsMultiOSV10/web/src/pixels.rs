//! Pixels for the page: plain RGBA when it is on this computer, otherwise packed with a small method the
//! page unpacks quickly (src/xwin/pixels.js): runs, pixels seen lately, small differences.

pub const PLAIN: u32 = 0;
pub const PACKED: u32 = 1;

/// ARGB pixels as the bytes R G B A; without alpha of their own (`opaque`) they are solid.
pub fn plain(px: &[u32], opaque: bool, out: &mut Vec<u8>) {
    let full = if opaque { 0xff00_0000 } else { 0 };
    out.extend(px.iter().flat_map(|p| {
        let p = p | full;
        [(p >> 16) as u8, (p >> 8) as u8, p as u8, (p >> 24) as u8]
    }));
}

/// One byte says what follows:
/// 00iiiiii the pixel seen lately in place i; 01rrggbb a difference of -2..1 each;
/// 10gggggg rrrrbbbb a larger one; 11nnnnnn the same again n + 1 times (n < 62);
/// 11111110 R G B; 11111111 R G B A.
pub fn packed(px: &[u32], opaque: bool, out: &mut Vec<u8>) {
    let full = if opaque { 0xff00_0000 } else { 0 };
    let mut seen = [0u32; 64];
    let mut last = 0xff00_0000u32;
    let mut run = 0u8;
    for p in px {
        let p = p | full;
        if p == last {
            run += 1;
            if run == 62 {
                out.push(0xc0 | (run - 1));
                run = 0;
            }
            continue;
        }
        if run > 0 {
            out.push(0xc0 | (run - 1));
            run = 0;
        }
        let (r, g, b, a) = (p >> 16 & 255, p >> 8 & 255, p & 255, p >> 24);
        let place = ((r * 3 + g * 5 + b * 7 + a * 11) & 63) as usize;
        if seen[place] == p {
            out.push(place as u8);
        } else {
            seen[place] = p;
            if a == last >> 24 {
                let d = |s: u32| (p >> s) as u8 as i8 as i32 - (last >> s) as u8 as i8 as i32;
                let wrap = |v: i32| v as i8 as i32;
                let (dr, dg, db) = (wrap(d(16)), wrap(d(8)), wrap(d(0)));
                let (rg, bg) = (wrap(dr - dg), wrap(db - dg));
                if [dr, dg, db].iter().all(|v| (-2..2).contains(v)) {
                    out.push((0x40 | (dr + 2) << 4 | (dg + 2) << 2 | (db + 2)) as u8);
                } else if (-32..32).contains(&dg) && (-8..8).contains(&rg) && (-8..8).contains(&bg) {
                    out.extend([(0x80 | (dg + 32)) as u8, ((rg + 8) << 4 | (bg + 8)) as u8]);
                } else {
                    out.extend([0xfe, r as u8, g as u8, b as u8]);
                }
            } else {
                out.extend([0xff, r as u8, g as u8, b as u8, a as u8]);
            }
        }
        last = p;
    }
    if run > 0 {
        out.push(0xc0 | (run - 1));
    }
}

/// A PNG as width, height and R G B A bytes (a copied picture for the clipboard of the system).
pub fn unpng(b: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    let mut d = png::Decoder::new(std::io::Cursor::new(b));
    d.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let mut r = d.read_info().ok()?;
    let mut px = vec![0; r.output_buffer_size()?];
    let i = r.next_frame(&mut px).ok()?;
    px.truncate(i.buffer_size());
    let rgba = match i.color_type {
        png::ColorType::Rgba => px,
        png::ColorType::GrayscaleAlpha => px.chunks(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        _ => return None,
    };
    Some((i.width, i.height, rgba))
}

/// A picture as PNG (icons, pointers).
pub fn png(w: i32, h: i32, argb: &[u32]) -> Option<Vec<u8>> {
    if w <= 0 || h <= 0 || argb.len() != (w * h) as usize {
        return None;
    }
    let mut px = vec![];
    plain(argb, false, &mut px);
    let mut out = vec![];
    let mut e = png::Encoder::new(&mut out, w as u32, h as u32);
    e.set_color(png::ColorType::Rgba);
    e.write_header().ok()?.write_image_data(&px).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_there_and_back() {
        let b = png(2, 1, &[0xff01_0203, 0x8004_0506]).unwrap();
        assert_eq!(unpng(&b), Some((2, 1, vec![1, 2, 3, 255, 4, 5, 6, 128])));
    }

    fn unpack(b: &[u8], n: usize) -> Vec<u32> {
        let (mut out, mut seen, mut last, mut i) = (vec![], [0u32; 64], 0xff00_0000u32, 0);
        while out.len() < n {
            let c = b[i] as u32;
            i += 1;
            let (r, g, bl) = (last >> 16 & 255, last >> 8 & 255, last & 255);
            let join = |r: u32, g: u32, b: u32, a: u32| a << 24 | (r & 255) << 16 | (g & 255) << 8 | (b & 255);
            last = match c {
                0xfe => {
                    i += 3;
                    join(b[i - 3] as u32, b[i - 2] as u32, b[i - 1] as u32, last >> 24)
                }
                0xff => {
                    i += 4;
                    join(b[i - 4] as u32, b[i - 3] as u32, b[i - 2] as u32, b[i - 1] as u32)
                }
                0..=0x3f => seen[c as usize],
                0x40..=0x7f => join(r.wrapping_add((c >> 4 & 3).wrapping_sub(2)), g.wrapping_add((c >> 2 & 3).wrapping_sub(2)), bl.wrapping_add((c & 3).wrapping_sub(2)), last >> 24),
                0x80..=0xbf => {
                    let (dg, s) = ((c & 63).wrapping_sub(32), b[i] as u32);
                    i += 1;
                    join(r.wrapping_add(dg).wrapping_add((s >> 4).wrapping_sub(8)), g.wrapping_add(dg), bl.wrapping_add(dg).wrapping_add((s & 15).wrapping_sub(8)), last >> 24)
                }
                _ => {
                    out.extend(std::iter::repeat_n(last, (c & 63) as usize));
                    last
                }
            };
            let p = last;
            seen[(((p >> 16 & 255) * 3 + (p >> 8 & 255) * 5 + (p & 255) * 7 + (p >> 24) * 11) & 63) as usize] = p;
            out.push(p);
        }
        out
    }

    #[test]
    fn packing_loses_nothing() {
        let mut x = 7u32;
        let mut px: Vec<u32> = vec![0xff00_0000; 200];
        for i in 0..4000u32 {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            px.push(match x >> 29 {
                0 => x | 0xff00_0000,
                1 => x,
                2 => 0xff00_0000 | i * 0x010101 & 0xffffff,
                3 | 4 => *px.last().unwrap(),
                _ => px.last().unwrap().wrapping_add(x >> 20 & 0x01_0102),
            });
        }
        let mut b = vec![];
        packed(&px, false, &mut b);
        assert!(unpack(&b, px.len()) == px);
        let mut flat = vec![];
        packed(&vec![0xffffff; 10_000], true, &mut flat);
        assert!(flat.len() < 200, "{}", flat.len());
    }
}
