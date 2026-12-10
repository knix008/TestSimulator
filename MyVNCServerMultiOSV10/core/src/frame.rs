//! Captured screens (32-bit B, G, R, X pixels) and finding what changed between two of them.

use crate::proto::{PixelFormat, Rect};

#[derive(Clone, Debug)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    /// B, G, R, X bytes, `width * 4` per row.
    pub data: Vec<u8>,
}

impl Frame {
    pub fn new(width: u32, height: u32) -> Frame {
        Frame { width, height, data: vec![0; (width * height * 4) as usize] }
    }
    pub fn stride(&self) -> usize {
        self.width as usize * 4
    }
    pub fn bounds(&self) -> Rect {
        Rect::new(0, 0, self.width.min(65535) as u16, self.height.min(65535) as u16)
    }
    /// The pixel at (x, y) as 0x00RRGGBB.
    #[inline]
    pub fn pixel(&self, x: u32, y: u32) -> u32 {
        let i = (y as usize * self.width as usize + x as usize) * 4;
        u32::from_le_bytes([self.data[i], self.data[i + 1], self.data[i + 2], 0])
    }
    #[inline]
    pub fn set_pixel(&mut self, x: u32, y: u32, rgb: u32) {
        let i = (y as usize * self.width as usize + x as usize) * 4;
        let b = rgb.to_le_bytes();
        self.data[i] = b[0];
        self.data[i + 1] = b[1];
        self.data[i + 2] = b[2];
        self.data[i + 3] = 255;
    }
    /// One row of a rectangle: `w` pixels from (x, y), 4 bytes each.
    #[inline]
    pub fn row(&self, x: u32, y: u32, w: u32) -> &[u8] {
        let start = (y as usize * self.width as usize + x as usize) * 4;
        &self.data[start..start + w as usize * 4]
    }
    /// All pixels of `r` as 0x00RRGGBB, row by row.
    pub fn pixels(&self, r: Rect) -> Vec<u32> {
        let mut out = Vec::with_capacity(r.area() as usize);
        for y in r.y as u32..r.bottom() {
            for px in self.row(r.x as u32, y, r.w as u32).chunks_exact(4) {
                out.push(u32::from_le_bytes([px[0], px[1], px[2], 0]));
            }
        }
        out
    }
    /// A copy of the part `r`.
    pub fn crop(&self, r: Rect) -> Frame {
        let r = r.intersect(&self.bounds());
        let mut out = Frame::new(r.w as u32, r.h as u32);
        for y in 0..r.h as u32 {
            let src = self.row(r.x as u32, r.y as u32 + y, r.w as u32);
            let start = y as usize * out.stride();
            out.data[start..start + src.len()].copy_from_slice(src);
        }
        out
    }
    /// A smaller copy (nearest pixel), at most `max_w` wide: the preview in the admin window.
    pub fn thumbnail(&self, max_w: u32) -> Frame {
        if self.width <= max_w || self.width == 0 {
            return self.clone();
        }
        let w = max_w.max(1);
        let h = ((self.height as u64 * w as u64) / self.width as u64).max(1) as u32;
        let mut out = Frame::new(w, h);
        for y in 0..h {
            let sy = (y as u64 * self.height as u64 / h as u64) as u32;
            for x in 0..w {
                let sx = (x as u64 * self.width as u64 / w as u64) as u32;
                let si = (sy as usize * self.width as usize + sx as usize) * 4;
                let di = (y as usize * w as usize + x as usize) * 4;
                out.data[di..di + 4].copy_from_slice(&self.data[si..si + 4]);
            }
        }
        out
    }
}

/// Rectangles of `region` where `new` differs from `old` (same size), found in `tile`×`tile` blocks
/// and merged: runs of changed blocks in a block row, then runs of rows with the same span.
pub fn changed_rects(old: &Frame, new: &Frame, region: Rect, tile: u32) -> Vec<Rect> {
    let region = region.intersect(&new.bounds());
    if region.is_empty() {
        return Vec::new();
    }
    if old.width != new.width || old.height != new.height {
        return vec![region];
    }
    let cols = (region.w as u32).div_ceil(tile);
    let rows = (region.h as u32).div_ceil(tile);
    let mut spans: Vec<Vec<(u32, u32)>> = Vec::with_capacity(rows as usize);
    for ty in 0..rows {
        let y0 = region.y as u32 + ty * tile;
        let y1 = (y0 + tile).min(region.bottom());
        let mut dirty = vec![false; cols as usize];
        for (tx, d) in dirty.iter_mut().enumerate() {
            let x0 = region.x as u32 + tx as u32 * tile;
            let w = tile.min(region.right() - x0);
            for y in y0..y1 {
                if old.row(x0, y, w) != new.row(x0, y, w) {
                    *d = true;
                    break;
                }
            }
        }
        let mut row_spans = Vec::new();
        let mut tx = 0usize;
        while tx < dirty.len() {
            if dirty[tx] {
                let start = tx;
                while tx < dirty.len() && dirty[tx] {
                    tx += 1;
                }
                row_spans.push((start as u32, tx as u32));
            } else {
                tx += 1;
            }
        }
        spans.push(row_spans);
    }
    // Merge equal spans of following block rows.
    let mut out = Vec::new();
    let mut open: Vec<(u32, u32, u32, u32)> = Vec::new(); // (c0, c1, first row, rows)
    for (ty, row_spans) in spans.iter().enumerate() {
        let ty = ty as u32;
        let mut still = Vec::new();
        for o in open.drain(..) {
            if row_spans.contains(&(o.0, o.1)) {
                still.push((o.0, o.1, o.2, o.3 + 1));
            } else {
                out.push(o);
            }
        }
        for &(c0, c1) in row_spans {
            if !still.iter().any(|s| s.0 == c0 && s.1 == c1) {
                still.push((c0, c1, ty, 1));
            }
        }
        open = still;
    }
    out.extend(open);
    out.into_iter()
        .map(|(c0, c1, r0, n)| {
            let x = region.x as u32 + c0 * tile;
            let y = region.y as u32 + r0 * tile;
            let w = ((c1 - c0) * tile).min(region.right() - x);
            let h = (n * tile).min(region.bottom() - y);
            Rect::new(x as u16, y as u16, w as u16, h as u16)
        })
        .collect()
}

/// Converts 0x00RRGGBB pixels into the client's pixel format.
#[derive(Clone)]
pub struct Translator {
    pub pf: PixelFormat,
    rt: [u32; 256],
    gt: [u32; 256],
    bt: [u32; 256],
    bytes: usize,
    fast: bool,
}

impl Translator {
    pub fn new(pf: PixelFormat) -> Translator {
        // A client without true colour gets the fixed 8-bit palette (see `colour_map_entries`).
        let pf = if pf.true_color { pf } else { PixelFormat::bgr233() };
        let table = |max: u16, shift: u8| {
            let mut t = [0u32; 256];
            for (v, slot) in t.iter_mut().enumerate() {
                *slot = (((v as u32 * max as u32) + 127) / 255) << shift;
            }
            t
        };
        Translator {
            pf,
            rt: table(pf.red_max, pf.red_shift),
            gt: table(pf.green_max, pf.green_shift),
            bt: table(pf.blue_max, pf.blue_shift),
            bytes: pf.bytes_per_pixel(),
            fast: pf.is_rgb888_le(),
        }
    }
    pub fn bytes_per_pixel(&self) -> usize {
        self.bytes
    }
    #[inline]
    pub fn value(&self, rgb: u32) -> u32 {
        self.rt[((rgb >> 16) & 255) as usize] | self.gt[((rgb >> 8) & 255) as usize] | self.bt[(rgb & 255) as usize]
    }
    #[inline]
    fn put_value(&self, v: u32, out: &mut Vec<u8>) {
        match (self.bytes, self.pf.big_endian) {
            (1, _) => out.push(v as u8),
            (2, false) => out.extend_from_slice(&(v as u16).to_le_bytes()),
            (2, true) => out.extend_from_slice(&(v as u16).to_be_bytes()),
            (_, false) => out.extend_from_slice(&v.to_le_bytes()),
            (_, true) => out.extend_from_slice(&v.to_be_bytes()),
        }
    }
    /// One pixel in the client's format (PIXEL).
    #[inline]
    pub fn put(&self, rgb: u32, out: &mut Vec<u8>) {
        if self.fast {
            out.extend_from_slice(&rgb.to_le_bytes());
        } else {
            self.put_value(self.value(rgb), out);
        }
    }
    /// A row of frame bytes (B, G, R, X) in the client's format.
    pub fn put_row(&self, src: &[u8], out: &mut Vec<u8>) {
        if self.fast {
            out.extend_from_slice(src);
            return;
        }
        for px in src.chunks_exact(4) {
            self.put_value(self.value(u32::from_le_bytes([px[0], px[1], px[2], 0])), out);
        }
    }
    /// ZRLE / TRLE compressed pixel: 3 bytes when a 32-bit true-colour value fits in three bytes.
    pub fn cpixel_len(&self) -> usize {
        if self.cpixel_three().is_some() {
            3
        } else {
            self.bytes
        }
    }
    /// Some(true) = the colour lives in the low three bytes, Some(false) = in the high three.
    fn cpixel_three(&self) -> Option<bool> {
        let pf = &self.pf;
        if !(pf.bpp == 32 && pf.depth <= 24 && pf.true_color) {
            return None;
        }
        let top = |max: u16, shift: u8| shift as u32 + (32 - (max as u32).leading_zeros());
        let low = top(pf.red_max, pf.red_shift).max(top(pf.green_max, pf.green_shift)).max(top(pf.blue_max, pf.blue_shift)) <= 24;
        let high = pf.red_shift >= 8 && pf.green_shift >= 8 && pf.blue_shift >= 8;
        if low {
            Some(true)
        } else if high {
            Some(false)
        } else {
            None
        }
    }
    pub fn put_cpixel(&self, rgb: u32, out: &mut Vec<u8>) {
        match self.cpixel_three() {
            None => self.put(rgb, out),
            Some(low) => {
                let v = self.value(rgb);
                let b = if self.pf.big_endian { v.to_be_bytes() } else { v.to_le_bytes() };
                // Little endian: the low bytes come first; big endian: last.
                let take_first = low != self.pf.big_endian;
                if take_first {
                    out.extend_from_slice(&b[0..3]);
                } else {
                    out.extend_from_slice(&b[1..4]);
                }
            }
        }
    }
    /// Tight's pixel: R, G, B when the client uses 32 bits at depth 24 with 8 bits per colour.
    pub fn tight_rgb24(&self) -> bool {
        let pf = &self.pf;
        pf.bpp == 32 && pf.depth == 24 && pf.true_color && pf.red_max == 255 && pf.green_max == 255 && pf.blue_max == 255
    }
    pub fn tpixel_len(&self) -> usize {
        if self.tight_rgb24() {
            3
        } else {
            self.bytes
        }
    }
    pub fn put_tpixel(&self, rgb: u32, out: &mut Vec<u8>) {
        if self.tight_rgb24() {
            out.extend_from_slice(&[(rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8]);
        } else {
            self.put(rgb, out);
        }
    }
}

/// SetColourMapEntries for clients without true colour: the 256 colours of the 8-bit BGR233 palette.
pub fn colour_map_entries() -> Vec<u8> {
    let mut out = vec![crate::proto::S_SET_COLOUR_MAP, 0, 0, 0, 1, 0];
    for i in 0u32..256 {
        let r = (i & 7) * 65535 / 7;
        let g = ((i >> 3) & 7) * 65535 / 7;
        let b = ((i >> 6) & 3) * 65535 / 3;
        out.extend_from_slice(&(r as u16).to_be_bytes());
        out.extend_from_slice(&(g as u16).to_be_bytes());
        out.extend_from_slice(&(b as u16).to_be_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changed_rects_merges_blocks() {
        let a = Frame::new(256, 256);
        let mut b = a.clone();
        for y in 10..70 {
            for x in 10..100 {
                b.set_pixel(x, y, 0xff0000);
            }
        }
        b.set_pixel(250, 250, 0x00ff00);
        let rects = changed_rects(&a, &b, a.bounds(), 32);
        assert_eq!(rects.len(), 2, "{rects:?}");
        assert!(rects.contains(&Rect::new(0, 0, 128, 96)));
        assert!(rects.contains(&Rect::new(224, 224, 32, 32)));
        assert!(changed_rects(&a, &a, a.bounds(), 32).is_empty());
    }

    #[test]
    fn translator_formats() {
        let t = Translator::new(PixelFormat::rgb565());
        let mut out = Vec::new();
        t.put(0xffffff, &mut out);
        assert_eq!(out, vec![0xff, 0xff]);
        let t = Translator::new(PixelFormat::rgb888());
        assert_eq!(t.cpixel_len(), 3);
        let mut out = Vec::new();
        t.put_cpixel(0x123456, &mut out);
        assert_eq!(out, vec![0x56, 0x34, 0x12]);
        let mut out = Vec::new();
        t.put_tpixel(0x123456, &mut out);
        assert_eq!(out, vec![0x12, 0x34, 0x56]);
        let mut be = PixelFormat::rgb888();
        be.big_endian = true;
        let t = Translator::new(be);
        let mut out = Vec::new();
        t.put_cpixel(0x123456, &mut out);
        assert_eq!(out, vec![0x12, 0x34, 0x56]);
    }
}
