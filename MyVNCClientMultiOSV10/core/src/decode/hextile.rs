//! Hextile: 16×16 tiles, each raw, or a background with coloured or plain sub-rectangles.
//! The background and foreground carry on from tile to tile within the rectangle.

use super::{bad, read_n, Block};
use crate::framebuffer::Framebuffer;
use crate::pixels::Pixels;
use crate::proto::Rect;
use std::io::{self, Read};
use std::sync::Mutex;

const RAW: u8 = 1;
const BACKGROUND: u8 = 2;
const FOREGROUND: u8 = 4;
const ANY_SUBRECTS: u8 = 8;
const COLOURED: u8 = 16;

pub fn decode(rd: &mut impl Read, r: Rect, px: &Pixels, fb: &Mutex<Framebuffer>) -> io::Result<()> {
    let (w, h) = (r.w as usize, r.h as usize);
    let mut bg = [0u8, 0, 0, 255];
    let mut fg = [255u8, 255, 255, 255];
    // A band of tiles at a time, put on the screen as it is finished.
    let mut ty = 0;
    while ty < h {
        let th = 16.min(h - ty);
        let mut band = Block::new(w, th);
        let mut tx = 0;
        while tx < w {
            let tw = 16.min(w - tx);
            let mut b = [0u8; 1];
            rd.read_exact(&mut b)?;
            let sub = b[0];
            if sub & RAW != 0 {
                let data = read_n(rd, tw * th * px.bytes)?;
                for y in 0..th {
                    for x in 0..tw {
                        band.set(tx + x, y, px.pixel(&data[(y * tw + x) * px.bytes..]));
                    }
                }
                tx += 16;
                continue;
            }
            if sub & BACKGROUND != 0 {
                bg = px.pixel(&read_n(rd, px.bytes)?);
            }
            band.fill(tx, 0, tw, th, bg);
            if sub & FOREGROUND != 0 {
                fg = px.pixel(&read_n(rd, px.bytes)?);
            }
            if sub & ANY_SUBRECTS != 0 {
                let mut n = [0u8; 1];
                rd.read_exact(&mut n)?;
                let coloured = sub & COLOURED != 0;
                let item = if coloured { px.bytes + 2 } else { 2 };
                let data = read_n(rd, n[0] as usize * item)?;
                for s in data.chunks_exact(item) {
                    let (c, g) = if coloured { (px.pixel(s), &s[px.bytes..]) } else { (fg, s) };
                    let (sx, sy) = ((g[0] >> 4) as usize, (g[0] & 15) as usize);
                    let (sw, sh) = ((g[1] >> 4) as usize + 1, (g[1] & 15) as usize + 1);
                    if sx + sw > tw || sy + sh > th {
                        return Err(bad("Hextile sub-rectangle outside its tile"));
                    }
                    band.fill(tx + sx, sy, sw, sh, c);
                }
            }
            tx += 16;
        }
        fb.lock().unwrap().put(Rect::new(r.x, r.y + ty as u16, r.w, th as u16), &band.data);
        ty += 16;
    }
    Ok(())
}
