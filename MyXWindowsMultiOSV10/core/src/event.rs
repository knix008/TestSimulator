//! Events: building them, their byte order, and delivering them to the programs that asked for them.
use crate::server::Server;

pub const KEY_PRESS: u32 = 1;
pub const KEY_RELEASE: u32 = 1 << 1;
pub const BUTTON_PRESS: u32 = 1 << 2;
pub const BUTTON_RELEASE: u32 = 1 << 3;
pub const ENTER: u32 = 1 << 4;
pub const LEAVE: u32 = 1 << 5;
pub const POINTER_MOTION: u32 = 1 << 6;
pub const MOTION_HINT: u32 = 1 << 7;
pub const BUTTON_MOTION: u32 = 1 << 13;
pub const KEYMAP_STATE: u32 = 1 << 14;
pub const EXPOSURE: u32 = 1 << 15;
pub const VISIBILITY: u32 = 1 << 16;
pub const STRUCTURE: u32 = 1 << 17;
pub const RESIZE_REDIRECT: u32 = 1 << 18;
pub const SUBSTRUCTURE: u32 = 1 << 19;
pub const SUBSTRUCTURE_REDIRECT: u32 = 1 << 20;
pub const FOCUS_CHANGE: u32 = 1 << 21;
pub const PROPERTY_CHANGE: u32 = 1 << 22;
pub const COLORMAP_CHANGE: u32 = 1 << 23;
pub const OWNER_GRAB: u32 = 1 << 24;

pub const SHAPE_EVENT: u8 = 64;

/// An event in little-endian order; the sequence number is filled in when it is sent.
#[derive(Clone, Copy)]
pub struct Ev {
    pub b: [u8; 32],
    p: usize,
}

impl Ev {
    pub fn new(code: u8, detail: u8) -> Self {
        let mut b = [0; 32];
        (b[0], b[1]) = (code, detail);
        Ev { b, p: 4 }
    }
    fn put(mut self, v: &[u8]) -> Self {
        self.b[self.p..self.p + v.len()].copy_from_slice(v);
        self.p += v.len();
        self
    }
    pub fn u32(self, v: u32) -> Self {
        self.put(&v.to_le_bytes())
    }
    pub fn i16(self, v: i32) -> Self {
        self.put(&(v.clamp(-32768, 32767) as i16).to_le_bytes())
    }
    pub fn d16(self, v: i32) -> Self {
        self.put(&(v.clamp(0, 65535) as u16).to_le_bytes())
    }
    pub fn u8(self, v: u8) -> Self {
        self.put(&[v])
    }
    pub fn zeros(mut self, n: usize) -> Self {
        self.p += n;
        self
    }
}

/// Field sizes of an event from byte 4 on.
fn layout(code: u8, detail: u8) -> &'static [u8] {
    match code & 0x7f {
        2..=8 => &[4, 4, 4, 4, 2, 2, 2, 2, 2],
        9 | 10 | 15 => &[4],
        12 => &[4, 2, 2, 2, 2, 2],
        13 => &[4, 2, 2, 2, 2, 2, 2],
        14 => &[4, 2],
        16 => &[4, 4, 2, 2, 2, 2, 2],
        17..=20 => &[4, 4],
        21 => &[4, 4, 4, 2, 2],
        22 => &[4, 4, 4, 2, 2, 2, 2, 2],
        23 => &[4, 4, 4, 2, 2, 2, 2, 2, 2],
        24 => &[4, 4, 2, 2],
        25 => &[4, 2, 2],
        26..=29 => &[4, 4, 4],
        30 => &[4, 4, 4, 4, 4, 4],
        31 => &[4, 4, 4, 4, 4],
        32 => &[4, 4],
        33 => match detail {
            8 => &[4, 4],
            16 => &[4, 4, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
            _ => &[4, 4, 4, 4, 4, 4, 4],
        },
        SHAPE_EVENT => &[4, 2, 2, 2, 2, 4],
        65 => &[4, 4, 4, 4, 4],
        66 => &[4, 4, 4, 4],
        67 => &[4, 4, 4, 2, 2, 2, 2, 2, 2, 2, 2],
        68 => &[4, 4, 4, 4, 4, 4, 2],
        69 => &[4, 4, 4, 4, 4, 4],
        70 => &[4, 4, 4, 4, 2, 2, 2, 2, 2, 2],
        71 if detail == 0 => &[4, 4, 4, 4, 2, 2, 2, 2, 2, 2],
        71 => &[4, 4, 4, 4, 4, 4, 2],
        // The keyboard's events: single bytes lie between their numbers.
        72 => match detail {
            1 => &[4, 1, 1, 2, 16, 2],
            2 => &[4, 6, 2, 2, 6, 2, 2],
            _ => &[4, 4, 4, 4],
        },
        _ => &[],
    }
}

/// Changes an event between the byte orders (both ways). The sequence number is not touched.
pub fn swap(b: &mut [u8; 32]) {
    let mut p = 4;
    for n in layout(b[0], b[1]) {
        if *n == 2 || *n == 4 {
            b[p..p + *n as usize].reverse();
        }
        p += *n as usize;
    }
}

impl Server {
    pub fn send(&mut self, client: u32, ev: &Ev) {
        let Some(c) = self.clients.get_mut(&client) else { return };
        let mut b = ev.b;
        // KeymapNotify is the one event without a sequence number.
        if b[0] & 0x7f != 11 {
            b[2..4].copy_from_slice(&if c.msb { c.seq.to_be_bytes() } else { c.seq.to_le_bytes() });
            if c.msb {
                swap(&mut b);
            }
        }
        c.out.extend_from_slice(&b);
    }
    /// The clients that selected any event of `mask` on a window.
    pub fn selecting(&self, win: u32, mask: u32) -> Vec<u32> {
        self.wins.get(&win).map(|w| w.masks.iter().filter(|m| m.1 & mask != 0).map(|m| m.0).collect()).unwrap_or_default()
    }
    pub fn deliver(&mut self, win: u32, mask: u32, ev: &Ev) -> bool {
        let to = self.selecting(win, mask);
        to.iter().for_each(|c| self.send(*c, ev));
        !to.is_empty()
    }
    /// A change of a window: told to those who watch the window, and to those who watch its parent.
    pub fn notify(&mut self, win: u32, make: impl Fn(u32) -> Ev) {
        self.deliver(win, STRUCTURE, &make(win));
        if let Some(p) = self.wins.get(&win).map(|w| w.parent).filter(|p| *p != 0) {
            self.deliver(p, SUBSTRUCTURE, &make(p));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn swapping_twice_restores() {
        for code in 2..=34u8 {
            let mut b = [0u8; 32];
            b.iter_mut().enumerate().for_each(|(i, v)| *v = i as u8);
            (b[0], b[1]) = (code, 32);
            let first = b;
            swap(&mut b);
            swap(&mut b);
            assert_eq!(b, first, "event {code}");
        }
    }
}
