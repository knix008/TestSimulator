//! Blending of premultiplied ARGB colours, and their conversion from and to the pixels of every format.
use crate::region::Rect;
use crate::render::Kind;
use crate::surface::Surface;

/// The colours of a rectangle: the same everywhere, or one for each pixel.
pub enum Cover {
    One(u32),
    Map(Vec<u32>),
}

impl Cover {
    fn row(&self, y: usize, w: usize) -> Result<u32, &[u32]> {
        match self {
            Cover::One(c) => Ok(*c),
            Cover::Map(v) => Err(&v[y * w..][..w]),
        }
    }
}

const RB: u32 = 0x00ff_00ff;

/// Every colour times a/255, rounded.
#[inline]
pub fn mul(c: u32, a: u32) -> u32 {
    let half = |v: u32| {
        let t = v * a + 0x0080_0080;
        (t + (t >> 8 & RB)) >> 8 & RB
    };
    half(c & RB) | half(c >> 8 & RB) << 8
}
/// The sum of every colour, at most 255.
#[inline]
pub fn add(a: u32, b: u32) -> u32 {
    let half = |a: u32, b: u32| {
        let t = a + b;
        (t | (0x0100_0100 - (t >> 8 & RB))) & RB
    };
    half(a & RB, b & RB) | half(a >> 8 & RB, b >> 8 & RB) << 8
}
#[inline]
fn each(a: u32, b: u32) -> u32 {
    let one = |s: u32| {
        let t = (a >> s & 255) * (b >> s & 255) + 128;
        (t + (t >> 8)) >> 8 << s
    };
    one(0) | one(8) | one(16) | one(24)
}

pub fn unpremultiply(c: u32) -> u32 {
    match c >> 24 {
        0 => 0,
        255 => c,
        a => a << 24 | [16, 8, 0].iter().fold(0, |v, s| v | (((c >> s & 255) * 255 + a / 2) / a).min(255) << s),
    }
}

#[inline]
pub fn decode(k: Kind, p: u32) -> u32 {
    let turn = |p: u32| p & 0xff00_ff00 | (p & 255) << 16 | p >> 16 & 255;
    let five = |v: u32| (v & 31) << 3 | (v & 31) >> 2;
    match k {
        Kind::Argb => p,
        Kind::Xrgb => p | 0xff00_0000,
        Kind::Abgr => turn(p),
        Kind::Xbgr => turn(p) | 0xff00_0000,
        Kind::R565 => 0xff00_0000 | five(p >> 11) << 16 | ((p >> 5 & 63) << 2 | (p >> 9 & 3)) << 8 | five(p),
        Kind::X555 => 0xff00_0000 | five(p >> 10) << 16 | five(p >> 5) << 8 | five(p),
        Kind::A8 => p << 24,
        Kind::A4 => (p & 15) * 17 << 24,
        Kind::A1 => if p & 1 != 0 { 0xff00_0000 } else { 0 },
    }
}
#[inline]
fn encode(k: Kind, c: u32) -> u32 {
    let turn = |p: u32| p & 0xff00_ff00 | (p & 255) << 16 | p >> 16 & 255;
    match k {
        Kind::Argb => c,
        Kind::Xrgb => c & 0x00ff_ffff,
        Kind::Abgr => turn(c),
        Kind::Xbgr => turn(c) & 0x00ff_ffff,
        Kind::R565 => (c >> 19 & 31) << 11 | (c >> 10 & 63) << 5 | c >> 3 & 31,
        Kind::X555 => (c >> 19 & 31) << 10 | (c >> 11 & 31) << 5 | c >> 3 & 31,
        Kind::A8 => c >> 24,
        Kind::A4 => c >> 28,
        Kind::A1 => c >> 31,
    }
}
pub fn decode_row(k: Kind, from: &[u32], to: &mut [u32]) {
    match k {
        Kind::Argb => to.copy_from_slice(from),
        Kind::Xrgb => to.iter_mut().zip(from).for_each(|(d, s)| *d = s | 0xff00_0000),
        _ => to.iter_mut().zip(from).for_each(|(d, s)| *d = decode(k, *s)),
    }
}

/// The parts of source and destination in the result, for source alpha `s` and destination alpha `d`.
#[inline]
fn factors(op: u8, s: u32, d: u32) -> (u32, u32) {
    match op {
        0 => (0, 0),
        1 => (255, 0),
        2 => (0, 255),
        3 => (255, 255 - s),
        4 => (255 - d, 255),
        5 => (d, 0),
        6 => (0, s),
        7 => (255 - d, 0),
        8 => (0, 255 - s),
        9 => (d, 255 - s),
        10 => (255 - d, s),
        11 => (255 - d, 255 - s),
        13 => (if s == 0 || 255 - d >= s { 255 } else { ((255 - d) * 255 + s / 2) / s }, 255),
        _ => (255, 255),
    }
}

/// One pixel: `s` the source, `a` the alpha of the source for every colour.
#[inline]
fn mix(op: u8, s: u32, a: u32, d: u32) -> u32 {
    if op >= 14 {
        return general(op, s, a, d);
    }
    let da = d >> 24;
    if a == (a >> 24) * 0x0101_0101 {
        let (fs, fd) = factors(op, a >> 24, da);
        return add(mul(s, fs), mul(d, fd));
    }
    let (mut x, mut y) = (0, 0);
    for k in [0, 8, 16, 24] {
        let (fs, fd) = factors(op, a >> k & 255, da);
        x |= fs << k;
        y |= fd << k;
    }
    add(each(s, x), each(d, y))
}

pub fn blend(dst: &mut Surface, kind: Kind, r: &Rect, op: u8, src: &Cover, mask: Option<&Cover>, component: bool) {
    let r = r.and(&dst.bounds());
    let w = r.w as usize;
    let mut line = vec![0u32; w];
    let mut held = vec![0u32; w];
    for y in 0..r.h {
        let o = ((r.y + y) * dst.w + r.x) as usize;
        let out = &mut dst.px[o..o + w];
        let s = src.row(y as usize, w);
        let m = mask.map(|m| m.row(y as usize, w));
        // The common cases without any reading back.
        if m.is_none() && (op == 1 || (op == 3 && matches!(s, Ok(c) if c >> 24 == 255))) {
            match s {
                Ok(c) => out.fill(encode(kind, c)),
                Err(v) => out.iter_mut().zip(v).for_each(|(d, s)| *d = encode(kind, *s)),
            }
            continue;
        }
        let direct = kind == Kind::Argb || (kind == Kind::Xrgb && op == 3 && !component);
        let d: &mut [u32] = if direct {
            &mut *out
        } else {
            decode_row(kind, out, &mut line);
            &mut line
        };
        if component && m.is_some() {
            for (i, d) in d.iter_mut().enumerate() {
                let s = s.unwrap_or_else(|v| v[i]);
                let m = m.unwrap().unwrap_or_else(|v| v[i]);
                let a = mul(m, s >> 24);
                *d = mix(op, each(s, m), a, *d);
            }
        } else {
            let colors: Result<u32, &[u32]> = match (s, m) {
                (s, None) => s,
                (s, Some(Ok(m))) if m >> 24 == 255 => s,
                (s, Some(m)) => {
                    for (i, h) in held.iter_mut().enumerate() {
                        let m = m.unwrap_or_else(|v| v[i]) >> 24;
                        *h = match m {
                            0 => 0,
                            255 => s.unwrap_or_else(|v| v[i]),
                            m => mul(s.unwrap_or_else(|v| v[i]), m),
                        };
                    }
                    Err(&held)
                }
            };
            if op == 3 {
                // In a picture without alpha the top byte stays unused, whatever is added to it.
                let top = if kind == Kind::Xrgb { 0x00ff_ffff } else { u32::MAX };
                for (i, d) in d.iter_mut().enumerate() {
                    let s = colors.unwrap_or_else(|v| v[i]);
                    *d = match s >> 24 {
                        255 => s & top,
                        0 if s == 0 => continue,
                        a => add(s, mul(*d, 255 - a)) & top,
                    };
                }
            } else {
                for (i, d) in d.iter_mut().enumerate() {
                    let s = colors.unwrap_or_else(|v| v[i]);
                    *d = mix(op, s, (s >> 24) * 0x0101_0101, *d);
                }
            }
        }
        if !direct {
            out.iter_mut().zip(&line).for_each(|(o, c)| *o = encode(kind, *c));
        }
    }
}

/// The rarely used operators: disjoint, conjoint, and the blend modes of PDF.
fn general(op: u8, s: u32, a: u32, d: u32) -> u32 {
    let part = |v: u32| -> [f32; 4] { [16, 8, 0, 24].map(|k| (v >> k & 255) as f32 / 255.0) };
    let (s, a, d) = (part(s), part(a), part(d));
    let da = d[3];
    let out: [f32; 4] = if op >= 0x30 {
        modes(op - 0x30, s, a, d)
    } else {
        let ratio = |x: f32, y: f32| if y <= 0.0 { 1.0 } else { (x / y).clamp(0.0, 1.0) };
        std::array::from_fn(|k| {
            let sa = a[k];
            // How much of each lies beside the other, and how much on it.
            let (so, dob) = if op < 0x20 { (ratio(1.0 - da, sa), ratio(1.0 - sa, da)) } else { (1.0 - ratio(da, sa), 1.0 - ratio(sa, da)) };
            let (si, di) = (1.0 - so, 1.0 - dob);
            let (fs, fd) = match op & 15 {
                0 => (0.0, 0.0),
                1 => (1.0, 0.0),
                2 => (0.0, 1.0),
                3 => (1.0, dob),
                4 => (so, 1.0),
                5 => (si, 0.0),
                6 => (0.0, di),
                7 => (so, 0.0),
                8 => (0.0, dob),
                9 => (si, dob),
                10 => (so, di),
                _ => (so, dob),
            };
            s[k] * fs + d[k] * fd
        })
    };
    let back = |v: f32| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u32;
    back(out[3]) << 24 | back(out[0]) << 16 | back(out[1]) << 8 | back(out[2])
}

fn modes(mode: u8, s: [f32; 4], a: [f32; 4], d: [f32; 4]) -> [f32; 4] {
    let da = d[3];
    let mut out = [0.0; 4];
    out[3] = a[3] + da - a[3] * da;
    if mode > 10 {
        let sa = a[3];
        let lum = |c: [f32; 3]| 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
        let sat = |c: [f32; 3]| c.iter().fold(0f32, |m, v| m.max(*v)) - c.iter().fold(f32::MAX, |m, v| m.min(*v));
        let with_lum = |c: [f32; 3], l: f32, top: f32| {
            let move_by = l - lum(c);
            let c = c.map(|v| v + move_by);
            let (lo, hi) = (c.iter().fold(f32::MAX, |m, v| m.min(*v)), c.iter().fold(f32::MIN, |m, v| m.max(*v)));
            c.map(|v| {
                let v = if lo < 0.0 && l - lo > 0.0 { l + (v - l) * l / (l - lo) } else { v };
                if hi > top && hi - l > 0.0 { l + (v - l) * (top - l) / (hi - l) } else { v }
            })
        };
        let with_sat = |c: [f32; 3], want: f32| {
            let (lo, n) = (c.iter().fold(f32::MAX, |m, v| m.min(*v)), sat(c));
            c.map(|v| if n > 0.0 { (v - lo) * want / n } else { 0.0 })
        };
        let (cs, cd) = ([s[0], s[1], s[2]], [d[0], d[1], d[2]]);
        // Each in terms of the other's alpha, so that both are on the scale sa · da.
        let (xs, xd) = (cs.map(|v| v * da), cd.map(|v| v * sa));
        let c = match mode {
            11 => with_lum(with_sat(xs, sat(xd)), lum(xd), sa * da),
            12 => with_lum(with_sat(xd, sat(xs)), lum(xd), sa * da),
            13 => with_lum(xs, lum(xd), sa * da),
            _ => with_lum(xd, lum(xs), sa * da),
        };
        (0..3).for_each(|k| out[k] = (1.0 - sa) * cd[k] + (1.0 - da) * cs[k] + c[k]);
        return out;
    }
    for k in 0..3 {
        let (s, d, sa) = (s[k], d[k], a[k]);
        let hard = |s: f32, sa: f32, d: f32, da: f32| if 2.0 * s <= sa { 2.0 * s * d } else { sa * da - 2.0 * (da - d) * (sa - s) };
        let b = match mode {
            0 => s * d,
            1 => s * da + d * sa - s * d,
            2 => hard(d, da, s, sa),
            3 => (s * da).min(d * sa),
            4 => (s * da).max(d * sa),
            5 => if d == 0.0 { 0.0 } else if d * sa >= da * (sa - s) { sa * da } else { sa * sa * d / (sa - s) },
            6 => if d >= da { sa * da } else if sa * (da - d) >= s * da || s == 0.0 { 0.0 } else { sa * (da - sa * (da - d) / s) },
            7 => hard(s, sa, d, da),
            8 => {
                if 2.0 * s <= sa || da == 0.0 {
                    if da == 0.0 { d * sa } else { d * sa - d * (da - d) * (sa - 2.0 * s) / da }
                } else {
                    let r = d / da;
                    let g = if 4.0 * d <= da { ((16.0 * r - 12.0) * r + 4.0) * r } else { r.sqrt() };
                    d * sa + da * (2.0 * s - sa) * (g - r)
                }
            }
            9 => (s * da - d * sa).abs(),
            _ => s * da + d * sa - 2.0 * s * d,
        };
        out[k] = (1.0 - sa) * d + (1.0 - da) * s + b;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arithmetic() {
        assert_eq!(mul(0xff804020, 255), 0xff804020);
        assert_eq!(mul(0xffffffff, 128), 0x80808080);
        assert_eq!(add(0x80ff0101, 0x80010203), 0xffff0304);
        for a in [0u32, 1, 127, 128, 200, 255] {
            for b in [0u32, 1, 127, 254, 255] {
                let want = ((a * b) as f64 / 255.0).round() as u32;
                assert_eq!(mul(a, b), want, "{a} {b}");
            }
        }
    }
    #[test]
    fn formats_return() {
        for k in [Kind::Argb, Kind::Abgr] {
            assert_eq!(encode(k, decode(k, 0x80112233)), 0x80112233);
        }
        for p in [0u32, 0x1234, 0xffff, 0x07e0] {
            assert_eq!(encode(Kind::R565, decode(Kind::R565, p)), p);
        }
        assert_eq!((encode(Kind::A8, decode(Kind::A8, 77)), encode(Kind::A1, decode(Kind::A1, 1))), (77, 1));
    }
    #[test]
    fn operators() {
        let run = |op, s, d| {
            let mut t = Surface::new(1, 1, 32);
            t.px[0] = d;
            blend(&mut t, Kind::Argb, &Rect::new(0, 0, 1, 1), op, &Cover::One(s), None, false);
            t.px[0]
        };
        assert_eq!(run(3, 0x80800000, 0xff0000ff), 0xff80007f);
        assert_eq!(run(0, 0x80800000, 0xff0000ff), 0);
        assert_eq!(run(5, 0xffffffff, 0x80000000), 0x80808080);
        assert_eq!(run(12, 0x80800000, 0xc0c00000), 0xffff0000);
        // The disjoint and conjoint forms of plain operators.
        assert_eq!((run(0x11, 0x80800000, 0xff0000ff), run(0x22, 0x80800000, 0xff0000ff)), (0x80800000, 0xff0000ff));
        // Multiply with white, and screen with black: nothing changes.
        assert_eq!((run(0x30, 0xffffffff, 0xff123456), run(0x31, 0xff000000, 0xff123456)), (0xff123456, 0xff123456));
    }
    #[test]
    fn every_colour_of_its_own() {
        let mut t = Surface::new(1, 1, 24);
        t.px[0] = 0x000000;
        blend(&mut t, Kind::Xrgb, &Rect::new(0, 0, 1, 1), 3, &Cover::One(0xffffffff), Some(&Cover::One(0xff00ff80)), true);
        assert_eq!(t.px[0], 0x00ff80);
    }
}
