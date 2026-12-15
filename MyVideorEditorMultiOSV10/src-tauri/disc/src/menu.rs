//! The menu of a DVD: each page is a short program stream (a picture, maybe with music) that gets a
//! subpicture here — the frames of its buttons, invisible until one is selected — and the description of
//! the buttons in its navigation packs.
use crate::{p16, p32, put, SECTOR};

/// A place on the screen, in pixels of the disc's picture (720 × 576 or 480), and where it leads.
#[derive(Clone, Debug)]
pub struct Button {
    pub x: u16,
    pub y: u16,
    pub w: u16,
    pub h: u16,
    pub to: Target,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    /// A title (1 = everything in a row when there are several videos) from a chapter on.
    Title(u8, u8),
    /// Another page of the menu, from 1.
    Page(u8),
}

/// The neighbours of each button: up, down, left, right (numbers from 1; itself where there is none).
pub fn neighbours(buttons: &[Button]) -> Vec<[u8; 4]> {
    let middle = |b: &Button| (i32::from(b.x) + i32::from(b.w) / 2, i32::from(b.y) + i32::from(b.h) / 2);
    let nearest = |from: usize, along: &dyn Fn((i32, i32)) -> (i32, i32)| {
        let (x, y) = middle(&buttons[from]);
        buttons
            .iter()
            .enumerate()
            .filter_map(|(n, b)| {
                let (bx, by) = middle(b);
                let (ahead, aside) = along((bx - x, by - y));
                (ahead > 8).then_some((ahead + aside.abs() * 3, n))
            })
            .min()
            .map_or(from, |(_, n)| n) as u8
            + 1
    };
    (0..buttons.len()).map(|n| [nearest(n, &|(x, y)| (-y, x)), nearest(n, &|(x, y)| (y, x)), nearest(n, &|(x, y)| (-x, y)), nearest(n, &|(x, y)| (x, y))]).collect()
}

/// The width of the frames, in pixels (lines are twice as rare, so rows count alike).
const EDGE: usize = 6;

/// The subpicture: the frames of the buttons in pixel value 1 on nothing. It is shown by force, as
/// menus are, and stays until the end.
pub fn subpicture(buttons: &[Button], height: usize) -> Vec<u8> {
    // Pixels of one line as (value, length) runs.
    let line = |y: usize| {
        let mut pixels = [0u8; 720];
        for b in buttons {
            let (x, top, w, h) = (usize::from(b.x), usize::from(b.y), usize::from(b.w), usize::from(b.h));
            if y < top || y >= top + h {
                continue;
            }
            let whole = y < top + EDGE || y + EDGE >= top + h;
            for (n, pixel) in pixels.iter_mut().enumerate().skip(x).take(w) {
                if whole || n < x + EDGE || n + EDGE >= x + w {
                    *pixel = 1;
                }
            }
        }
        encode(&pixels)
    };
    let mut out = vec![0u8; 4];
    let mut field = |from: usize| {
        let at = out.len();
        for y in (from..height).step_by(2) {
            out.extend(line(y));
        }
        at as u16
    };
    let (even, odd) = (field(0), field(1));
    let control = out.len() as u16;
    let bottom = height - 1;
    out.extend_from_slice(&[0, 0]); // at once
    out.extend_from_slice(&control.to_be_bytes()); // the last (and only) sequence points at itself
    out.push(0x00); // shown by force
    out.extend_from_slice(&[0x03, 0x00, 0x10]); // colours: value 1 is colour 1
    out.extend_from_slice(&[0x04, 0x00, 0x00]); // all of it clear
    out.extend_from_slice(&[0x05, 0, 0x02, 0xcf, 0, (bottom >> 8) as u8, bottom as u8]);
    out.push(0x06);
    out.extend_from_slice(&even.to_be_bytes());
    out.extend_from_slice(&odd.to_be_bytes());
    out.push(0xff);
    if out.len() % 2 == 1 {
        out.push(0xff);
    }
    let size = out.len() as u16;
    p16(&mut out, 0, size);
    p16(&mut out, 2, control);
    out
}

/// One line in the subpicture's run lengths of 4, 8, 12 or 16 bits, filled to a whole byte.
fn encode(pixels: &[u8]) -> Vec<u8> {
    let mut nibbles: Vec<u8> = Vec::new();
    let mut at = 0;
    while at < pixels.len() {
        let value = pixels[at];
        let mut run = pixels[at..].iter().take_while(|p| **p == value).count();
        let to_end = at + run == pixels.len();
        if to_end {
            nibbles.extend_from_slice(&[0, 0, 0, value]);
            break;
        }
        run = run.min(255);
        let code = (run as u16) << 2 | u16::from(value);
        let digits = match run {
            0..=3 => 1,
            4..=15 => 2,
            16..=63 => 3,
            _ => 4,
        };
        nibbles.extend((0..digits).rev().map(|n| (code >> (n * 4) & 15) as u8));
        at += run;
    }
    if nibbles.len() % 2 == 1 {
        nibbles.push(0);
    }
    nibbles.chunks(2).map(|n| n[0] << 4 | n[1]).collect()
}

/// The subpicture as packs of the program stream, from the clock `scr` on (`step` apart), shown at `pts`.
pub fn packs(picture: &[u8], scr: u32, step: u32, pts: u32) -> Vec<[u8; SECTOR]> {
    const FIRST: usize = SECTOR - 14 - 9 - 5 - 1;
    const REST: usize = SECTOR - 14 - 9 - 1;
    let mut out = Vec::new();
    let mut left = picture;
    while !left.is_empty() {
        let first = out.is_empty();
        let room = if first { FIRST } else { REST };
        // A small gap is filled inside the packet's header, a large one by a padding packet.
        let take = left.len().min(room);
        let gap = room - take;
        let stuffing = if gap < 7 { gap } else { 0 };
        let mut s = [0u8; SECTOR];
        put(&mut s, 0, &pack_header(scr.wrapping_add(step * out.len() as u32)));
        let header = if first { 5 } else { 0 } + stuffing;
        let len = 3 + header + 1 + take;
        put(&mut s, 14, &[0, 0, 1, 0xbd, (len >> 8) as u8, len as u8, 0x81, if first { 0x80 } else { 0 }, header as u8]);
        let mut at = 23;
        if first {
            put(&mut s, at, &[0x21 | (pts >> 29 & 6) as u8, (pts >> 22) as u8, (pts >> 14) as u8 | 1, (pts >> 7) as u8, (pts << 1) as u8 | 1]);
            at += 5;
        }
        s[at..at + stuffing].fill(0xff);
        at += stuffing;
        s[at] = 0x20;
        put(&mut s, at + 1, &left[..take]);
        at += 1 + take;
        if at < SECTOR {
            let len = SECTOR - at - 6;
            put(&mut s, at, &[0, 0, 1, 0xbe, (len >> 8) as u8, len as u8]);
            s[at + 6..].fill(0xff);
        }
        left = &left[take..];
        out.push(s);
    }
    out
}

/// A pack header with the clock `scr` (90 kHz) and the rate of a DVD.
fn pack_header(scr: u32) -> [u8; 14] {
    let mut b = [0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0x01, 0x89, 0xc3, 0xf8];
    b[4] = 0x44 | (scr >> 27 & 0x18) as u8 | (scr >> 28 & 3) as u8;
    b[5] = (scr >> 20) as u8;
    b[6] = 4 | (scr >> 12 & 0xf8) as u8 | (scr >> 13 & 3) as u8;
    b[7] = (scr >> 5) as u8;
    b[8] = 4 | (scr << 3) as u8;
    b
}

/// The command of a button. A chapter is remembered in a register by a chain without a picture
/// (`helper` finds its number), because one command cannot do both.
pub fn command(to: Target, helper: impl Fn(u8, u8) -> u16) -> [u8; 8] {
    match to {
        Target::Page(n) => link_chain(u16::from(n)),
        Target::Title(title, chapter) => link_chain(helper(title, chapter)),
    }
}

pub const fn link_chain(n: u16) -> [u8; 8] {
    [0x20, 0x04, 0, 0, 0, 0, (n >> 8) as u8, n as u8]
}

/// Describes the buttons in a navigation pack: `first` in the page's first one, where the description
/// is new; later it goes on.
pub fn fill_buttons(s: &mut [u8; SECTOR], buttons: &[Button], commands: &[[u8; 8]], starts: u32, first: bool) {
    const AT: usize = 0x2d + 0x60; // the highlight information in the PCI
    p16(s, AT, if first { 1 } else { 2 });
    p32(s, AT + 2, starts);
    p32(s, AT + 6, u32::MAX);
    p32(s, AT + 10, u32::MAX);
    p16(s, AT + 14, 0x1000); // one group, for every kind of screen
    s[AT + 17] = buttons.len() as u8;
    s[AT + 18] = buttons.len() as u8; // all can be chosen by their number
    // Colours of the frame (value 1): selected and pressed. The rest stays clear.
    put(s, AT + 22, &[0x00, 0x10, 0x00, 0xf0, 0x00, 0x20, 0x00, 0xf0]);
    for (n, ((b, near), command)) in buttons.iter().zip(neighbours(buttons)).zip(commands).enumerate().take(36) {
        let at = AT + 22 + 24 + n * 18;
        let (x1, x2, y1, y2) = (b.x, b.x + b.w - 1, b.y, b.y + b.h - 1);
        // Two bits of colour set (1), ten of the start, ten of the end.
        let span = |a: u16, b: u16| [(a >> 4 & 0x3f) as u8, (a << 4 & 0xf0) as u8 | (b >> 8 & 3) as u8, b as u8];
        put(s, at, &span(x1, x2));
        s[at] |= 0x40;
        put(s, at + 3, &span(y1, y2));
        put(s, at + 6, &near);
        put(s, at + 10, command);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn button(x: u16, y: u16) -> Button {
        Button { x, y, w: 100, h: 60, to: Target::Page(1) }
    }

    #[test]
    fn buttons_find_their_neighbours() {
        // Two rows of three, and one below.
        let all: Vec<Button> = [(50, 50), (200, 50), (350, 50), (50, 150), (200, 150), (350, 150), (200, 300)].into_iter().map(|(x, y)| button(x, y)).collect();
        let near = neighbours(&all);
        assert_eq!(near[0], [1, 4, 1, 2]);
        assert_eq!(near[4], [2, 7, 4, 6]);
        assert_eq!(near[6], [5, 7, 4, 6], "a lone button reaches the row above and its sides");
    }

    #[test]
    fn lines_are_run_lengths() {
        let mut pixels = [0u8; 720];
        pixels[300..303].fill(1);
        pixels[310..330].fill(1);
        // 255 + 45 clear, 3 set, 7 clear, 20 set, the rest clear.
        assert_eq!(encode(&pixels), [0x03, 0xfc, 0x0b, 0x4d, 0x1c, 0x05, 0x10, 0x00, 0x00]);
    }

    #[test]
    fn a_subpicture_fills_whole_packs() {
        let picture = subpicture(&[(50, 50), (200, 50), (350, 50), (50, 150), (200, 150), (350, 150)].map(|(x, y)| button(x, y)), 576);
        assert_eq!(usize::from(u16::from_be_bytes([picture[0], picture[1]])), picture.len());
        let all = packs(&picture, 100, 10, 5000);
        assert!(all.len() > 1);
        let mut back = Vec::new();
        for s in &all {
            let (len, header) = (usize::from(u16::from_be_bytes([s[18], s[19]])), usize::from(s[22]));
            assert_eq!(s[23 + header], 0x20);
            back.extend_from_slice(&s[24 + header..20 + len]);
        }
        assert_eq!(back, picture);
    }
}
