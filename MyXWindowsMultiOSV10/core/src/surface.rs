//! Pixel storage of pixmaps and top-level windows, and painting into it.
use crate::raster::Mask;
use crate::region::{Rect, Region};
use std::sync::{Arc, Mutex};

pub struct Surface {
    pub w: i32,
    pub h: i32,
    pub depth: u8,
    /// One pixel value per entry, whatever the depth.
    pub px: Vec<u32>,
}
pub type SurfRef = Arc<Mutex<Surface>>;

pub fn depth_mask(depth: u8) -> u32 {
    if depth >= 32 {
        u32::MAX
    } else {
        (1 << depth) - 1
    }
}

impl Surface {
    pub fn new(w: i32, h: i32, depth: u8) -> Self {
        Surface { w, h, depth, px: vec![0; w as usize * h as usize] }
    }
    pub fn shared(w: i32, h: i32, depth: u8) -> SurfRef {
        Arc::new(Mutex::new(Self::new(w, h, depth)))
    }
    pub fn bounds(&self) -> Rect {
        Rect::new(0, 0, self.w, self.h)
    }
    #[inline]
    pub fn get(&self, x: i32, y: i32) -> u32 {
        self.px[(y * self.w + x) as usize]
    }
    /// The pixels of a rectangle; what lies outside reads as 0.
    pub fn read(&self, r: &Rect) -> Vec<u32> {
        let mut out = vec![0; (r.w.max(0) as usize) * (r.h.max(0) as usize)];
        let c = r.and(&self.bounds());
        for y in c.y..c.b() {
            let s = (y * self.w + c.x) as usize;
            let d = ((y - r.y) * r.w + c.x - r.x) as usize;
            out[d..d + c.w as usize].copy_from_slice(&self.px[s..s + c.w as usize]);
        }
        out
    }
}

/// What a pixel is painted with.
pub enum Src<'a> {
    Solid(u32),
    Tile { s: &'a Surface, ox: i32, oy: i32 },
    Stipple { s: &'a Surface, ox: i32, oy: i32, fg: u32, bg: Option<u32> },
}

impl Src<'_> {
    #[inline]
    fn at(&self, x: i32, y: i32) -> Option<u32> {
        match self {
            Src::Solid(c) => Some(*c),
            Src::Tile { s, ox, oy } => Some(s.get((x - ox).rem_euclid(s.w), (y - oy).rem_euclid(s.h))),
            Src::Stipple { s, ox, oy, fg, bg } => {
                if s.get((x - ox).rem_euclid(s.w), (y - oy).rem_euclid(s.h)) != 0 {
                    Some(*fg)
                } else {
                    *bg
                }
            }
        }
    }
}

/// The raster operation and the planes it changes.
#[derive(Clone, Copy)]
pub struct Op {
    pub alu: u8,
    pub planes: u32,
}

impl Op {
    pub const COPY: Op = Op { alu: 3, planes: u32::MAX };
    #[inline]
    fn mix(&self, s: u32, d: u32) -> u32 {
        let v = match self.alu {
            0 => 0,
            1 => s & d,
            2 => s & !d,
            3 => s,
            4 => !s & d,
            5 => d,
            6 => s ^ d,
            7 => s | d,
            8 => !s & !d,
            9 => !s ^ d,
            10 => !d,
            11 => s | !d,
            12 => !s,
            13 => !s | d,
            14 => !s | !d,
            _ => u32::MAX,
        };
        (v & self.planes) | (d & !self.planes)
    }
    fn plain(&self, dm: u32) -> bool {
        self.alu == 3 && self.planes & dm == dm
    }
}

fn row<'a>(dst: &'a mut Surface, c: &Rect, y: i32) -> &'a mut [u32] {
    let o = (y * dst.w + c.x) as usize;
    &mut dst.px[o..o + c.w as usize]
}

pub fn fill_rect(dst: &mut Surface, clip: &Region, r: &Rect, src: &Src, op: Op) {
    let dm = depth_mask(dst.depth);
    let all = dst.bounds();
    for k in &clip.rects {
        let c = k.and(r).and(&all);
        if c.empty() {
            continue;
        }
        for y in c.y..c.b() {
            let out = row(dst, &c, y);
            if let (Src::Solid(v), true) = (src, op.plain(dm)) {
                out.fill(v & dm);
                continue;
            }
            for (i, d) in out.iter_mut().enumerate() {
                if let Some(s) = src.at(c.x + i as i32, y) {
                    *d = op.mix(s, *d) & dm;
                }
            }
        }
    }
}

pub fn fill_mask(dst: &mut Surface, clip: &Region, m: &Mask, src: &Src, op: Op) {
    let dm = depth_mask(dst.depth);
    let all = dst.bounds();
    for k in &clip.rects {
        let c = k.and(&m.r).and(&all);
        if c.empty() {
            continue;
        }
        for y in c.y..c.b() {
            let o = ((y - m.r.y) * m.r.w + c.x - m.r.x) as usize;
            let bits = &m.bits[o..o + c.w as usize];
            for (i, (d, b)) in row(dst, &c, y).iter_mut().zip(bits).enumerate() {
                if *b != 0 {
                    if let Some(s) = src.at(c.x + i as i32, y) {
                        *d = op.mix(s, *d) & dm;
                    }
                }
            }
        }
    }
}

/// Paints a block of pixels (as wide as `at`) through the clip.
pub fn put(dst: &mut Surface, clip: &Region, at: &Rect, px: &[u32], op: Op) {
    let dm = depth_mask(dst.depth);
    let all = dst.bounds();
    let plain = op.plain(dm);
    for k in &clip.rects {
        let c = k.and(at).and(&all);
        if c.empty() {
            continue;
        }
        for y in c.y..c.b() {
            let o = ((y - at.y) * at.w + c.x - at.x) as usize;
            let s = &px[o..o + c.w as usize];
            let out = row(dst, &c, y);
            if plain && dm == u32::MAX {
                out.copy_from_slice(s);
            } else {
                out.iter_mut().zip(s).for_each(|(d, s)| *d = op.mix(*s, *d) & dm);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn raster_operations() {
        // Bits of the result for (source, destination) = (1,1) (1,0) (0,1) (0,0), from the X protocol.
        let table: [u32; 16] = [0b0000, 0b1000, 0b0100, 0b1100, 0b0010, 0b1010, 0b0110, 0b1110, 0b0001, 0b1001, 0b0101, 0b1101, 0b0011, 0b1011, 0b0111, 0b1111];
        for (alu, want) in table.iter().enumerate() {
            let got = Op { alu: alu as u8, planes: 15 }.mix(0b1100, 0b1010);
            assert_eq!(got & 15, *want, "function {alu}");
        }
    }
    #[test]
    fn clip_planes_and_tiles() {
        let mut d = Surface::new(6, 2, 24);
        let clip = Region::rect(Rect::new(1, 0, 4, 2));
        fill_rect(&mut d, &clip, &Rect::new(-5, -5, 50, 50), &Src::Solid(0xffffff), Op { alu: 3, planes: 0xff });
        assert_eq!(d.px[..6], [0, 255, 255, 255, 255, 0]);
        let mut t = Surface::new(2, 1, 24);
        t.px = vec![1, 2];
        fill_rect(&mut d, &clip, &Rect::new(0, 0, 6, 1), &Src::Tile { s: &t, ox: 1, oy: 0 }, Op::COPY);
        assert_eq!(d.px[..6], [0, 1, 2, 1, 2, 0]);
    }
}
