//! The mouse pointer's shape for the client to draw (Cursor and XCursor pseudo-encodings),
//! and drawing it into the picture for clients that cannot.

use crate::frame::{Frame, Translator};
use crate::proto::*;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CursorShape {
    pub width: u16,
    pub height: u16,
    pub hot_x: u16,
    pub hot_y: u16,
    /// R, G, B, A bytes.
    pub rgba: Vec<u8>,
}

impl CursorShape {
    /// The arrow used when the system cannot tell its pointer's shape.
    pub fn arrow() -> CursorShape {
        const ART: [&str; 18] = [
            "X           ",
            "XX          ",
            "X.X         ",
            "X..X        ",
            "X...X       ",
            "X....X      ",
            "X.....X     ",
            "X......X    ",
            "X.......X   ",
            "X........X  ",
            "X.....XXXXX ",
            "X..X..X     ",
            "X.X X..X    ",
            "XX  X..X    ",
            "X    X..X   ",
            "     X..X   ",
            "      XX    ",
            "            ",
        ];
        let (w, h) = (12u16, 18u16);
        let mut rgba = Vec::with_capacity(w as usize * h as usize * 4);
        for row in ART {
            for ch in row.chars() {
                match ch {
                    'X' => rgba.extend_from_slice(&[0, 0, 0, 255]),
                    '.' => rgba.extend_from_slice(&[255, 255, 255, 255]),
                    _ => rgba.extend_from_slice(&[0, 0, 0, 0]),
                }
            }
        }
        CursorShape { width: w, height: h, hot_x: 0, hot_y: 0, rgba }
    }

    fn mask(&self) -> Vec<u8> {
        let row_bytes = (self.width as usize).div_ceil(8);
        let mut mask = vec![0u8; row_bytes * self.height as usize];
        for y in 0..self.height as usize {
            for x in 0..self.width as usize {
                if self.rgba[(y * self.width as usize + x) * 4 + 3] > 127 {
                    mask[y * row_bytes + x / 8] |= 0x80 >> (x % 8);
                }
            }
        }
        mask
    }

    /// The Cursor pseudo-rectangle: pixels in the client's format, then the mask.
    pub fn rich(&self, tr: &Translator, out: &mut Vec<u8>) {
        out.rect_header(Rect::new(self.hot_x, self.hot_y, self.width, self.height), ENC_RICH_CURSOR);
        for px in self.rgba.chunks_exact(4) {
            let a = px[3] as u32;
            // Premultiply on black so a half-transparent shadow is not a solid block.
            let c = |v: u8| if a > 127 { v as u32 } else { 0 };
            tr.put((c(px[0]) << 16) | (c(px[1]) << 8) | c(px[2]), out);
        }
        out.extend_from_slice(&self.mask());
    }

    /// The XCursor pseudo-rectangle: two colours (dark and light) and two bitmaps.
    pub fn xcursor(&self, out: &mut Vec<u8>) {
        out.rect_header(Rect::new(self.hot_x, self.hot_y, self.width, self.height), ENC_X_CURSOR);
        if self.width == 0 || self.height == 0 {
            return;
        }
        out.extend_from_slice(&[0, 0, 0, 255, 255, 255]);
        let row_bytes = (self.width as usize).div_ceil(8);
        let mut bits = vec![0u8; row_bytes * self.height as usize];
        for y in 0..self.height as usize {
            for x in 0..self.width as usize {
                let i = (y * self.width as usize + x) * 4;
                let lum = self.rgba[i] as u32 * 3 + self.rgba[i + 1] as u32 * 6 + self.rgba[i + 2] as u32;
                if lum < 1280 {
                    bits[y * row_bytes + x / 8] |= 0x80 >> (x % 8);
                }
            }
        }
        out.extend_from_slice(&bits);
        out.extend_from_slice(&self.mask());
    }

    /// Draws the pointer into `frame` with its hot spot at (x, y) (for clients without a cursor encoding).
    pub fn draw(&self, frame: &mut Frame, x: i32, y: i32) {
        for cy in 0..self.height as i32 {
            for cx in 0..self.width as i32 {
                let fx = x - self.hot_x as i32 + cx;
                let fy = y - self.hot_y as i32 + cy;
                if fx < 0 || fy < 0 || fx >= frame.width as i32 || fy >= frame.height as i32 {
                    continue;
                }
                let i = ((cy * self.width as i32 + cx) * 4) as usize;
                let a = self.rgba[i + 3] as u32;
                if a == 0 {
                    continue;
                }
                let under = frame.pixel(fx as u32, fy as u32);
                let mixc = |src: u8, shift: u32| ((src as u32 * a + ((under >> shift) & 255) * (255 - a)) / 255) << shift;
                frame.set_pixel(fx as u32, fy as u32, mixc(self.rgba[i], 16) | mixc(self.rgba[i + 1], 8) | mixc(self.rgba[i + 2], 0));
            }
        }
    }
}
