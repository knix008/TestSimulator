//! Hextile: 16×16 tiles, each raw or a background with (mono or coloured) sub-rectangles.

use super::{most_common, subrects};
use crate::frame::{Frame, Translator};
use crate::proto::Rect;

pub const RAW: u8 = 1;
pub const BACKGROUND: u8 = 2;
pub const FOREGROUND: u8 = 4;
pub const ANY_SUBRECTS: u8 = 8;
pub const COLOURED: u8 = 16;

pub fn encode(frame: &Frame, r: Rect, tr: &Translator, out: &mut Vec<u8>) {
    let bpp = tr.bytes_per_pixel();
    let mut last_bg: Option<u32> = None;
    let mut last_fg: Option<u32> = None;
    for tile in super::split(r, 16, 16) {
        let px = frame.pixels(tile);
        let (tw, th) = (tile.w as usize, tile.h as usize);
        let bg = most_common(&px);
        let mut other: Option<u32> = None;
        let mut colours = 1;
        for &p in &px {
            if p != bg && Some(p) != other {
                if other.is_none() {
                    other = Some(p);
                    colours = 2;
                } else {
                    colours = 3;
                    break;
                }
            }
        }
        let mut flags = 0u8;
        let mut body = Vec::new();
        if Some(bg) != last_bg {
            flags |= BACKGROUND;
            tr.put(bg, &mut body);
        }
        if colours == 1 {
            out.push(flags);
            out.extend_from_slice(&body);
            last_bg = Some(bg);
            continue;
        }
        let subs = subrects(&px, tw, th, bg);
        let raw_size = tw * th * bpp;
        if colours == 2 {
            let fg = other.unwrap_or(bg);
            let size = body.len() + 1 + subs.len() * 2 + if Some(fg) != last_fg { bpp } else { 0 };
            if subs.len() <= 255 && size < raw_size {
                flags |= ANY_SUBRECTS;
                if Some(fg) != last_fg {
                    flags |= FOREGROUND;
                    tr.put(fg, &mut body);
                }
                body.push(subs.len() as u8);
                for (_, x, y, w, h) in &subs {
                    body.push(((*x as u8) << 4) | *y as u8);
                    body.push((((*w - 1) as u8) << 4) | (*h - 1) as u8);
                }
                out.push(flags);
                out.extend_from_slice(&body);
                last_bg = Some(bg);
                last_fg = Some(fg);
                continue;
            }
        } else {
            let size = body.len() + 1 + subs.len() * (bpp + 2);
            if subs.len() <= 255 && size < raw_size {
                flags |= ANY_SUBRECTS | COLOURED;
                body.push(subs.len() as u8);
                for (c, x, y, w, h) in &subs {
                    tr.put(*c, &mut body);
                    body.push(((*x as u8) << 4) | *y as u8);
                    body.push((((*w - 1) as u8) << 4) | (*h - 1) as u8);
                }
                out.push(flags);
                out.extend_from_slice(&body);
                last_bg = Some(bg);
                last_fg = None;
                continue;
            }
        }
        out.push(RAW);
        for y in tile.y as u32..tile.bottom() {
            tr.put_row(frame.row(tile.x as u32, y, tile.w as u32), out);
        }
        last_bg = None;
        last_fg = None;
    }
}
