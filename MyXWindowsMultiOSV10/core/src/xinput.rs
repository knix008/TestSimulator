//! XInput 2: the pointer and the keyboard as devices, with events and grabs of their own.
use crate::ext::*;
use crate::input::Grab;
use crate::server::*;
use crate::wire::*;

/// The numbers of the devices: the pointer and keyboard programs see, and the real ones behind them.
const POINTER: u16 = 2;
const KEYBOARD: u16 = 3;
const MOUSE: u16 = 4;
const KEYS: u16 = 5;

const BUTTONS: u16 = 10;
const ANY_MODIFIER: u32 = 1 << 31;

fn is_pointer(device: u16) -> bool {
    matches!(device, POINTER | MOUSE)
}
fn f16(r: &mut Rd) -> XResult<i32> {
    Ok(r.u32()? as i32 >> 16)
}
fn put16(r: &mut Reply, v: i32) {
    r.u32((v << 16) as u32);
}
fn put32(r: &mut Reply, v: i32) {
    r.u32(v as u32).u32(0);
}
fn mask(r: &mut Rd, words: usize) -> XResult<u32> {
    let mut m = 0;
    for i in 0..words {
        let v = r.u32()?;
        if i == 0 {
            m = v;
        }
    }
    Ok(m)
}

impl Server {
    /// The clients that selected an event of XInput2 on a window. Events are those of the master devices.
    pub fn xi_selecting(&self, w: u32, kind: u16) -> Vec<(u32, u32)> {
        if self.ext.xi.is_empty() {
            return vec![];
        }
        let device = if matches!(kind, 2 | 3 | 9 | 10 | 13 | 14) { KEYBOARD } else { POINTER };
        let mut v: Vec<(u32, u32)> = vec![];
        for ((c, win, d), m) in &self.ext.xi {
            if *win == w && (*d < 2 || *d == device) && m >> kind & 1 == 1 && !v.iter().any(|o| o.0 == *c) {
                v.push((*c, *m));
            }
        }
        v
    }

    fn xi_tail(&self, r: &mut Reply) {
        let mods = self.input.mods as u32;
        let locked = mods & (crate::keys::LOCK as u32 | 16);
        // Modifiers: held, latched, locked and all; then the same for groups, of which there is one.
        r.u32(mods & !locked).u32(0).u32(locked).u32(mods).u32(0);
    }
    fn xi_buttons(&self) -> u32 {
        (self.input.buttons as u32 >> 8 & 31) << 1
    }

    /// Sends one of the device events (2 to 8) and focus events (9, 10), with the numbers of the core ones.
    pub fn xi_send(&mut self, c: u32, kind: u16, detail: u32, win: u32, child: u32, mode: u8, flags: u32) {
        let (ox, oy) = self.origin(win);
        let (x, y, now, buttons) = (self.input.x, self.input.y, self.now(), self.xi_buttons());
        let key = matches!(kind, 2 | 3 | 9 | 10);
        let (device, source) = if key { (KEYBOARD, KEYS) } else { (POINTER, MOUSE) };
        let mut tail = Reply::raw(self.clients.get(&c).is_some_and(|c| c.msb));
        self.xi_tail(&mut tail);
        let f = self.input.focus;
        let focused = f == 1 || f == win || (f > 1 && self.is_inside(win, f));
        self.send_long(c, XINPUT, kind, |r| {
            r.u16(device).u32(now);
            if kind >= 7 {
                r.u16(source).u8(mode).u8(detail as u8);
            } else {
                r.u32(detail);
            }
            r.u32(ROOT).u32(win).u32(child);
            put16(r, x);
            put16(r, y);
            put16(r, x - ox);
            put16(r, y - oy);
            if kind >= 7 {
                r.u8(1).u8(focused as u8).u16(1);
            } else {
                r.u16(1).u16(if key { 0 } else { 1 }).u16(source).u16(0).u32(flags);
            }
            r.bytes(&tail.b).u32(buttons);
            if !key && kind < 7 {
                // The two axes of the pointer.
                r.u32(3);
                put32(r, x);
                put32(r, y);
            }
        });
    }

    /// Events straight from the devices, for programs that asked for them on the root window.
    pub fn xi_raw(&mut self, kind: u16, detail: u32, delta: (i32, i32)) {
        let to = self.xi_selecting(ROOT, kind);
        let now = self.now();
        let (device, source) = if kind < 15 { (KEYBOARD, KEYS) } else { (POINTER, MOUSE) };
        for (c, _) in to {
            self.send_long(c, XINPUT, kind, |r| {
                let moves = kind == 17;
                r.u16(device).u32(now).u32(detail).u16(source).u16(moves as u16).u32(0).u32(0);
                if moves {
                    r.u32(3);
                    for _ in 0..2 {
                        put32(r, delta.0);
                        put32(r, delta.1);
                    }
                }
            });
        }
    }

    fn describe_device(&mut self, r: &mut Reply, id: u16) {
        let pointer = is_pointer(id);
        let name = match id {
            POINTER => "Virtual core pointer",
            KEYBOARD => "Virtual core keyboard",
            MOUSE => "Pointer",
            _ => "Keyboard",
        };
        let (kind, other) = match id {
            POINTER => (1, KEYBOARD),
            KEYBOARD => (2, POINTER),
            MOUSE => (3, POINTER),
            _ => (4, KEYBOARD),
        };
        r.u16(id).u16(kind).u16(other).u16(if pointer { 3 } else { 1 }).u16(name.len() as u16).u8(1).u8(0).bytes(name.as_bytes()).pad4();
        let source = if pointer { MOUSE } else { KEYS };
        if !pointer {
            r.u16(0).u16(2 + 248).u16(source).u16(248);
            (8..256u32).for_each(|k| {
                r.u32(k);
            });
            return;
        }
        r.u16(1).u16(2 + 1 + BUTTONS).u16(source).u16(BUTTONS).u32(self.xi_buttons());
        for n in ["Button Left", "Button Middle", "Button Right", "Button Wheel Up", "Button Wheel Down", "Button Horiz Wheel Left", "Button Horiz Wheel Right", "Button Side", "Button Extra", "Button Unknown"] {
            r.u32(self.atom(n));
        }
        for (i, (n, max, v)) in [("Rel X", self.screen.w, self.input.x), ("Rel Y", self.screen.h, self.input.y)].into_iter().enumerate() {
            r.u16(2).u16(11).u16(source).u16(i as u16).u32(self.atom(n));
            put32(r, 0);
            put32(r, max - 1);
            put32(r, v);
            r.u32(1).u8(1).zero(3);
        }
    }

    pub fn xinput_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        let msb = self.clients[&c].msb;
        match minor {
            1 => self.reply(c, 1, |r| {
                r.u16(2).u16(3).u8(1);
            }),
            2 => self.reply(c, 2, |r| {
                r.u8(0);
            }),
            40 => {
                let w = self.win_arg(r)?;
                let (x, y) = (self.input.x, self.input.y);
                let (ox, oy) = self.origin(w);
                let child = if w == ROOT { self.input.top.filter(|t| *t != ROOT) } else { self.child_at(w, x - ox, y - oy) }.unwrap_or(0);
                let mut b = Reply::new(msb, 40);
                b.u32(ROOT).u32(child);
                for v in [x, y, x - ox, y - oy] {
                    put16(&mut b, v);
                }
                b.u8(1).u8(0).u16(1);
                self.xi_tail(&mut b);
                b.u32(self.xi_buttons());
                self.reply(c, 40, |r| *r = b);
            }
            41 => {
                let (src, dst) = (r.u32()?, r.u32()?);
                r.skip(12)?;
                let _ = src;
                let (x, y) = (f16(r)?, f16(r)?);
                self.warp_to(dst, x, y)?;
            }
            42 | 43 | 44 => {}
            45 => self.reply(c, 45, |r| {
                r.u8(1).u8(0).u16(POINTER);
            }),
            46 => {
                let w = self.win_arg(r)?;
                let n = r.u16()?;
                r.skip(2)?;
                for _ in 0..n {
                    let (device, words) = (r.u16()?, r.u16()?);
                    match mask(r, words as usize)? {
                        0 => self.ext.xi.remove(&(c, w, device)),
                        m => self.ext.xi.insert((c, w, device), m),
                    };
                }
            }
            47 => {
                let (major, minor) = (r.u16()?, r.u16()?);
                let v = (major, minor).min((2, 3));
                self.reply(c, 47, |r| {
                    r.u16(v.0).u16(v.1);
                });
            }
            48 => {
                let which: Vec<u16> = match r.u16()? {
                    0 => vec![POINTER, KEYBOARD, MOUSE, KEYS],
                    1 => vec![POINTER, KEYBOARD],
                    d if (POINTER..=KEYS).contains(&d) => vec![d],
                    d => return Err(XErr(ERR_XINPUT, d as u32)),
                };
                let mut b = Reply::new(msb, 48);
                b.u16(which.len() as u16).zero(22);
                which.iter().for_each(|d| self.describe_device(&mut b, *d));
                self.reply(c, 48, |r| *r = b);
            }
            49 => {
                let (w, t) = (r.u32()?, r.u32()?);
                self.focus_request(w, 2, t)?;
            }
            50 => {
                let f = self.input.focus;
                self.reply(c, 50, |r| {
                    r.u32(f);
                });
            }
            51 => {
                let (window, t) = (self.win_arg(r)?, r.u32()?);
                let cursor = self.cursor_arg(r)?;
                let device = r.u16()?;
                let (mode, paired, owner) = (r.u8()?, r.u8()?, r.u8()?);
                r.skip(1)?;
                let words = r.u16()? as usize;
                let m = mask(r, words)?;
                let pointer = is_pointer(device);
                let (pm, km) = if pointer { (mode, paired) } else { (paired, mode) };
                let g = Grab { client: c, window, owner_events: owner != 0, mask: 0, xi: Some(m), cursor, sync_pointer: pm == 0, sync_keyboard: km == 0, passive: false, implicit: false, key: 0 };
                let status = self.start_grab(g, !pointer, t);
                self.reply(c, 51, |r| {
                    r.u8(status);
                });
            }
            52 => {
                let t = r.u32()?;
                let device = r.u16()?;
                self.stop_grab(c, !is_pointer(device), t);
            }
            53 => {
                r.skip(4)?;
                let (device, mode) = (r.u16()?, r.u8()?);
                let core = match (is_pointer(device), mode) {
                    (true, 0..=2) => mode,
                    (false, 0..=2) => mode + 3,
                    (true, 3) => 3,
                    (false, 3) => 0,
                    (_, 4) => 6,
                    (_, 5) => 7,
                    _ => return Ok(()),
                };
                self.allow(c, core)?;
            }
            54 => {
                r.skip(4)?;
                let window = self.win_arg(r)?;
                let cursor = self.cursor_arg(r)?;
                let (detail, device, n, words) = (r.u32()?, r.u16()?, r.u16()?, r.u16()? as usize);
                let (kind, mode, paired, owner) = (r.u8()?, r.u8()?, r.u8()?, r.u8()?);
                r.skip(2)?;
                let m = mask(r, words)?;
                let _ = device;
                let mut failed = vec![];
                for _ in 0..n {
                    let mods = r.u32()?;
                    if kind > 1 {
                        continue;
                    }
                    let key = kind == 1;
                    let (pm, km) = if key { (paired, mode) } else { (mode, paired) };
                    let grab = Grab { client: c, window, owner_events: owner != 0, mask: 0, xi: Some(m), cursor: cursor.clone(), sync_pointer: pm == 0, sync_keyboard: km == 0, passive: true, implicit: false, key: detail as u8 };
                    let core = if mods & ANY_MODIFIER != 0 { 0x8000 } else { mods as u16 };
                    if self.add_passive(Passive { client: c, key, detail: detail as u8, mods: core, grab }, window).is_err() {
                        failed.push(mods);
                    }
                }
                self.reply(c, 54, |r| {
                    r.u16(failed.len() as u16).zero(22);
                    failed.iter().for_each(|f| {
                        r.u32(*f).u8(1).zero(3);
                    });
                });
            }
            55 => {
                let (w, detail) = (self.win_arg(r)?, r.u32()?);
                let (_, n, kind) = (r.u16()?, r.u16()?, r.u8()?);
                r.skip(3)?;
                for _ in 0..n {
                    let mods = r.u32()?;
                    let core = if mods & ANY_MODIFIER != 0 { 0x8000 } else { mods as u16 };
                    self.remove_passive(c, w, kind == 1, detail as u8, core);
                }
            }
            56 => self.reply(c, 56, |r| {
                r.u16(0);
            }),
            57 | 58 => {}
            59 => self.reply(c, 59, |_| {}),
            60 => {
                let w = self.win_arg(r)?;
                let mine: Vec<(u16, u32)> = self.ext.xi.iter().filter(|(k, _)| (k.0, k.1) == (c, w)).map(|(k, m)| (k.2, *m)).collect();
                self.reply(c, 60, |r| {
                    r.u16(mine.len() as u16).zero(22);
                    mine.iter().for_each(|m| {
                        r.u16(m.0).u16(1).u32(m.1);
                    });
                });
            }
            61 => {}
            // The older XInput 1 is there only by name: its devices are the core ones.
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    /// Focus events of XInput2 beside the core ones.
    pub fn xi_focus(&mut self, w: u32, into: bool, detail: u8, mode: u8) {
        let kind = if into { 9 } else { 10 };
        for (c, _) in self.xi_selecting(w, kind) {
            self.xi_send(c, kind, detail as u32, w, 0, mode, 0);
        }
    }

}
