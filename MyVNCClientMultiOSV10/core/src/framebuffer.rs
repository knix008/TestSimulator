//! The remote screen as RGBA, and the parts of it that changed since the window last drew it.

use crate::proto::Rect;

const MAX_DIRTY: usize = 24;

pub struct Framebuffer {
    pub width: u16,
    pub height: u16,
    /// RGBA, row after row.
    pub data: Vec<u8>,
    dirty: Vec<Rect>,
}

impl Framebuffer {
    pub fn new(width: u16, height: u16) -> Framebuffer {
        let mut fb = Framebuffer { width, height, data: Vec::new(), dirty: Vec::new() };
        fb.resize(width, height);
        fb
    }

    pub fn bounds(&self) -> Rect {
        Rect::new(0, 0, self.width, self.height)
    }

    /// A new size: black, all of it to draw.
    pub fn resize(&mut self, width: u16, height: u16) {
        self.width = width;
        self.height = height;
        self.data = [0u8, 0, 0, 255].repeat(width as usize * height as usize);
        self.dirty = vec![self.bounds()];
    }

    pub fn mark(&mut self, r: Rect) {
        let r = r.intersect(&self.bounds());
        if r.is_empty() {
            return;
        }
        // Touching or overlapping rectangles become one.
        let mut merged = r;
        loop {
            let before = self.dirty.len();
            self.dirty.retain(|d| {
                let near = d.x as u32 <= merged.right() && merged.x as u32 <= d.right() && d.y as u32 <= merged.bottom() && merged.y as u32 <= d.bottom();
                if near {
                    merged = merged.union(d);
                }
                !near
            });
            if self.dirty.len() == before {
                break;
            }
        }
        self.dirty.push(merged);
        if self.dirty.len() > MAX_DIRTY {
            let all = self.dirty.iter().fold(Rect::default(), |a, d| a.union(d));
            self.dirty = vec![all];
        }
    }

    pub fn has_dirty(&self) -> bool {
        !self.dirty.is_empty()
    }

    pub fn take_dirty(&mut self) -> Vec<Rect> {
        std::mem::take(&mut self.dirty)
    }

    /// Everything to draw again (a new window, a theme change).
    pub fn mark_all(&mut self) {
        self.dirty = vec![self.bounds()];
    }

    /// Writes an RGBA block (`w`×`h`, rows of w*4 bytes) at `r` (cut to the screen).
    pub fn put(&mut self, r: Rect, rgba: &[u8]) {
        let c = r.intersect(&self.bounds());
        if c.is_empty() {
            return;
        }
        let src_stride = r.w as usize * 4;
        let dst_stride = self.width as usize * 4;
        let dx = (c.x - r.x) as usize;
        let dy = (c.y - r.y) as usize;
        for row in 0..c.h as usize {
            let s = (dy + row) * src_stride + dx * 4;
            let d = (c.y as usize + row) * dst_stride + c.x as usize * 4;
            let n = c.w as usize * 4;
            if s + n <= rgba.len() {
                self.data[d..d + n].copy_from_slice(&rgba[s..s + n]);
            }
        }
        self.mark(c);
    }

    pub fn fill(&mut self, r: Rect, colour: [u8; 4]) {
        let c = r.intersect(&self.bounds());
        if c.is_empty() {
            return;
        }
        let stride = self.width as usize * 4;
        for y in c.y as usize..c.bottom() as usize {
            let row = &mut self.data[y * stride + c.x as usize * 4..y * stride + c.right() as usize * 4];
            for px in row.chunks_exact_mut(4) {
                px.copy_from_slice(&colour);
            }
        }
        self.mark(c);
    }

    /// CopyRect: `r` gets what was at (sx, sy).
    pub fn copy(&mut self, r: Rect, sx: u16, sy: u16) {
        let src = Rect::new(sx, sy, r.w, r.h).intersect(&self.bounds());
        let dst = Rect::new(r.x, r.y, src.w, src.h).intersect(&self.bounds());
        if dst.is_empty() || src.is_empty() {
            return;
        }
        let w = dst.w.min(src.w) as usize * 4;
        let h = dst.h.min(src.h) as usize;
        let stride = self.width as usize * 4;
        let rows: Box<dyn Iterator<Item = usize>> = if dst.y > src.y { Box::new((0..h).rev()) } else { Box::new(0..h) };
        for row in rows {
            let s = (src.y as usize + row) * stride + src.x as usize * 4;
            let d = (dst.y as usize + row) * stride + dst.x as usize * 4;
            self.data.copy_within(s..s + w, d);
        }
        self.mark(dst);
    }

    /// The pixels of `r` (already inside the screen) as RGBA rows.
    pub fn region(&self, r: Rect) -> Vec<u8> {
        let r = r.intersect(&self.bounds());
        let stride = self.width as usize * 4;
        let mut out = Vec::with_capacity(r.area() as usize * 4);
        for y in r.y as usize..r.bottom() as usize {
            out.extend_from_slice(&self.data[y * stride + r.x as usize * 4..y * stride + r.right() as usize * 4]);
        }
        out
    }

    /// Changed parts as one message for the window: u32 count, then per part x, y, w, h (u32,
    /// little endian) and its RGBA. Empty when nothing changed.
    pub fn take_update(&mut self) -> Vec<u8> {
        let parts = self.take_dirty();
        if parts.is_empty() {
            return Vec::new();
        }
        let size: usize = parts.iter().map(|r| 16 + r.area() as usize * 4).sum();
        let mut out = Vec::with_capacity(4 + size);
        out.extend_from_slice(&(parts.len() as u32).to_le_bytes());
        for r in parts {
            for v in [r.x as u32, r.y as u32, r.w as u32, r.h as u32] {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&self.region(r));
        }
        out
    }

    /// A smaller copy (whole pixels averaged) for the address book's pictures: RGB.
    pub fn thumbnail(&self, max_w: u16) -> (u16, u16, Vec<u8>) {
        let (w, h) = (self.width as usize, self.height as usize);
        if w == 0 || h == 0 {
            return (0, 0, Vec::new());
        }
        let tw = (max_w as usize).min(w).max(1);
        let th = (h * tw / w).max(1);
        let mut out = Vec::with_capacity(tw * th * 3);
        for ty in 0..th {
            let y0 = ty * h / th;
            let y1 = ((ty + 1) * h / th).max(y0 + 1);
            for tx in 0..tw {
                let x0 = tx * w / tw;
                let x1 = ((tx + 1) * w / tw).max(x0 + 1);
                let (mut r, mut g, mut b, mut n) = (0u32, 0u32, 0u32, 0u32);
                // Every other pixel is enough for a small picture.
                for y in (y0..y1).step_by(2) {
                    for x in (x0..x1).step_by(2) {
                        let i = (y * w + x) * 4;
                        r += self.data[i] as u32;
                        g += self.data[i + 1] as u32;
                        b += self.data[i + 2] as u32;
                        n += 1;
                    }
                }
                let n = n.max(1);
                out.extend_from_slice(&[(r / n) as u8, (g / n) as u8, (b / n) as u8]);
            }
        }
        (tw as u16, th as u16, out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dirty_parts_merge() {
        let mut fb = Framebuffer::new(100, 100);
        fb.take_dirty();
        fb.fill(Rect::new(0, 0, 10, 10), [255, 0, 0, 255]);
        fb.fill(Rect::new(10, 0, 10, 10), [0, 255, 0, 255]);
        fb.fill(Rect::new(80, 80, 10, 10), [0, 0, 255, 255]);
        let d = fb.take_dirty();
        assert_eq!(d.len(), 2);
        assert!(d.contains(&Rect::new(0, 0, 20, 10)));
    }

    #[test]
    fn copy_overlapping() {
        let mut fb = Framebuffer::new(4, 4);
        for y in 0..4u16 {
            fb.fill(Rect::new(0, y, 4, 1), [y as u8, 0, 0, 255]);
        }
        fb.copy(Rect::new(0, 1, 4, 3), 0, 0);
        assert_eq!(fb.data[4 * 4], 0);
        assert_eq!(fb.data[4 * 4 * 3], 2);
    }

    #[test]
    fn put_clips_and_update_encodes() {
        let mut fb = Framebuffer::new(4, 4);
        fb.take_dirty();
        fb.put(Rect::new(2, 2, 4, 4), &[9u8; 4 * 4 * 4]);
        let u = fb.take_update();
        assert_eq!(u32::from_le_bytes([u[0], u[1], u[2], u[3]]), 1);
        assert_eq!(u.len(), 4 + 16 + 2 * 2 * 4);
        let (w, h, px) = fb.thumbnail(2);
        assert_eq!((w, h, px.len()), (2, 2, 12));
    }
}
