//! The extensions: their numbers, what they keep, and the small ones (generic events, XTEST, buffers that
//! are swapped, Present, the list of screens for Xinerama).
use crate::damage::Damage;
use crate::event::Ev;
use crate::host::HostCmd;
use crate::input::Dev;
use crate::region::Region;
use crate::render::{GlyphSet, Picture};
use crate::server::*;
use crate::surface::Surface;
use crate::sync::{Alarm, Counter, Wait};
use crate::wire::*;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

pub const GE: u8 = 131;
pub const RENDER: u8 = 132;
pub const XFIXES: u8 = 133;
pub const DAMAGE: u8 = 134;
pub const COMPOSITE: u8 = 135;
pub const SYNC: u8 = 136;
pub const RANDR: u8 = 137;
pub const XINERAMA: u8 = 138;
pub const XKB: u8 = 139;
pub const XINPUT: u8 = 140;
pub const XTEST: u8 = 141;
pub const PRESENT: u8 = 142;
pub const DBE: u8 = 143;
pub const GLX: u8 = 144;

pub const EV_XFIXES: u8 = 65;
pub const EV_DAMAGE: u8 = 67;
pub const EV_SYNC: u8 = 68;
pub const EV_RANDR: u8 = 70;
pub const EV_XKB: u8 = 72;
pub const EV_XINPUT: u8 = 75;
pub const EV_GLX: u8 = 96;

pub const ERR_RENDER: u8 = 128;
pub const ERR_XFIXES: u8 = 134;
pub const ERR_DAMAGE: u8 = 136;
pub const ERR_SYNC: u8 = 137;
pub const ERR_RANDR: u8 = 140;
pub const ERR_XKB: u8 = 144;
pub const ERR_XINPUT: u8 = 145;
pub const ERR_DBE: u8 = 150;
pub const ERR_GLX: u8 = 160;

/// Name, request number, first event and first error.
pub const EXTENSIONS: [(&str, u8, u8, u8); 17] = [
    ("BIG-REQUESTS", 128, 0, 0),
    ("XC-MISC", 129, 0, 0),
    ("SHAPE", 130, crate::event::SHAPE_EVENT, 0),
    ("Generic Event Extension", GE, 0, 0),
    ("RENDER", RENDER, 0, ERR_RENDER),
    ("XFIXES", XFIXES, EV_XFIXES, ERR_XFIXES),
    ("DAMAGE", DAMAGE, EV_DAMAGE, ERR_DAMAGE),
    ("Composite", COMPOSITE, 0, 0),
    ("SYNC", SYNC, EV_SYNC, ERR_SYNC),
    ("RANDR", RANDR, EV_RANDR, ERR_RANDR),
    ("XINERAMA", XINERAMA, 0, 0),
    ("XKEYBOARD", XKB, EV_XKB, ERR_XKB),
    ("XInputExtension", XINPUT, EV_XINPUT, ERR_XINPUT),
    ("XTEST", XTEST, 0, 0),
    ("Present", PRESENT, 0, 0),
    ("DOUBLE-BUFFER", DBE, 0, ERR_DBE),
    ("GLX", GLX, EV_GLX, ERR_GLX),
];

/// What programs made with extensions, by its number.
#[derive(Default)]
pub struct Ext {
    pub pictures: HashMap<u32, Rc<Picture>>,
    pub glyphs: HashMap<u32, Rc<RefCell<GlyphSet>>>,
    pub regions: HashMap<u32, Region>,
    pub damages: HashMap<u32, Damage>,
    pub counters: HashMap<u32, Counter>,
    pub alarms: HashMap<u32, Alarm>,
    pub fences: HashMap<u32, bool>,
    /// Second buffers of windows: the window and the kind of swap.
    pub buffers: HashMap<u32, u32>,
    /// GLX contexts, drawables and the windows behind them.
    pub glx: HashMap<u32, crate::glx::Thing>,
    /// Who watches selections (client, window, selection) and cursors, with which events.
    pub watch_selection: HashMap<(u32, u32, u32), u32>,
    pub watch_cursor: Vec<(u32, u32)>,
    /// RANDR and Present: (client, window) and the events, Present with the number of its event.
    pub watch_screen: HashMap<(u32, u32), u16>,
    pub watch_present: HashMap<u32, (u32, u32, u32)>,
    /// XInput2: (client, window, device) and the events.
    pub xi: HashMap<(u32, u32, u16), u32>,
    /// XKB: what each client wants to hear about, and whether it wants no releases of repeated keys.
    pub xkb: HashMap<u32, crate::xkb::Wish>,
    pub waiting: HashMap<u32, Vec<Wait>>,
    pub cursor_serial: u32,
    pub hidden_by: HashMap<u32, u32>,
    pub present_serial: u64,
}

impl Ext {
    pub fn has(&self, id: u32) -> bool {
        self.pictures.contains_key(&id) || self.glyphs.contains_key(&id) || self.regions.contains_key(&id) || self.damages.contains_key(&id) || self.counters.contains_key(&id) || self.alarms.contains_key(&id) || self.fences.contains_key(&id) || self.glx.contains_key(&id)
    }
    /// The numbers in use of one client.
    pub fn numbers(&self, client: u32) -> Vec<u32> {
        let mut v: Vec<u32> = vec![];
        v.extend(self.pictures.keys());
        v.extend(self.glyphs.keys());
        v.extend(self.regions.keys());
        v.extend(self.damages.keys());
        v.extend(self.counters.keys());
        v.extend(self.alarms.keys());
        v.extend(self.fences.keys());
        v.extend(self.glx.keys());
        v.retain(|i| Server::owner_of(*i) == client);
        v
    }
    pub fn forget(&mut self, client: u32) {
        let other = |i: &u32| Server::owner_of(*i) != client;
        self.pictures.retain(|i, _| other(i));
        self.glyphs.retain(|i, _| other(i));
        self.regions.retain(|i, _| other(i));
        self.damages.retain(|i, _| other(i));
        self.counters.retain(|i, _| other(i));
        self.alarms.retain(|i, _| other(i));
        self.fences.retain(|i, _| other(i));
        self.buffers.retain(|i, _| other(i));
        self.glx.retain(|i, _| other(i));
    }
    pub fn client_gone(&mut self, client: u32) {
        self.watch_selection.retain(|k, _| k.0 != client);
        self.watch_cursor.retain(|w| w.0 != client);
        self.watch_screen.retain(|k, _| k.0 != client);
        self.watch_present.retain(|_, w| w.0 != client);
        self.xi.retain(|k, _| k.0 != client);
        self.xkb.remove(&client);
        self.waiting.remove(&client);
        self.hidden_by.remove(&client);
    }
    pub fn window_gone(&mut self, w: u32) {
        self.watch_selection.retain(|k, _| k.1 != w);
        self.watch_screen.retain(|k, _| k.1 != w);
        self.watch_present.retain(|_, v| v.1 != w);
        self.xi.retain(|k, _| k.1 != w);
        self.damages.retain(|_, d| d.drawable != w);
    }
}

impl Server {
    pub fn ext_request(&mut self, c: u32, op: u8, minor: u8, r: &mut Rd) -> XResult {
        match op {
            GE => {
                self.reply(c, 0, |r| {
                    r.u16(1).u16(0);
                });
                Ok(())
            }
            RENDER => self.render_request(c, minor, r),
            XFIXES => self.xfixes_request(c, minor, r),
            DAMAGE => self.damage_request(c, minor, r),
            COMPOSITE => self.composite_request(c, minor, r),
            SYNC => self.sync_request(c, minor, r),
            RANDR => self.randr_request(c, minor, r),
            XINERAMA => self.xinerama_request(c, minor, r),
            XKB => self.xkb_request(c, minor, r),
            XINPUT => self.xinput_request(c, minor, r),
            XTEST => self.xtest_request(c, minor, r),
            PRESENT => self.present_request(c, minor, r),
            DBE => self.buffer_request(c, minor, r),
            GLX => self.glx_request(c, minor, r),
            _ => Err(XErr(BAD_REQUEST, 0)),
        }
    }

    /// Sends an event longer than 32 bytes. `fill` writes what follows the event type.
    pub fn send_long(&mut self, client: u32, ext: u8, kind: u16, fill: impl FnOnce(&mut Reply)) {
        let Some(c) = self.clients.get_mut(&client) else { return };
        let mut r = Reply::raw(c.msb);
        r.u8(35).u8(ext).u16(c.seq).u32(0).u16(kind);
        fill(&mut r);
        r.pad4();
        while r.b.len() < 32 {
            r.b.push(0);
        }
        let len = (r.b.len() as u32 - 32) / 4;
        r.b[4..8].copy_from_slice(&if c.msb { len.to_be_bytes() } else { len.to_le_bytes() });
        c.out.extend(r.b);
    }

    // ------------------------------------------------------------ XTEST

    fn xtest_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 2, |r| {
                r.u16(2);
            }),
            1 => {
                let w = self.win_arg(r)?;
                let id = r.u32()?;
                let shown = self.wins[&w].cursor.as_ref().map(|c| std::sync::Arc::as_ptr(&c.def));
                let same = match id {
                    0 => shown.is_none(),
                    1 => std::sync::Arc::as_ptr(&self.input.cursor_def()) == shown.unwrap_or(std::ptr::null()),
                    id => self.cursors.get(&id).map(|c| std::sync::Arc::as_ptr(&c.def)) == shown,
                };
                self.reply(c, same as u8, |_| {});
            }
            2 => {
                let (kind, detail) = (r.u8()? & 0x7f, r.u8()?);
                r.skip(2 + 4)?;
                let root = r.u32()?;
                r.skip(8)?;
                let (x, y) = (r.i16()?, r.i16()?);
                match kind {
                    2 | 3 => self.device(Dev::Key { code: detail, down: kind == 2 }),
                    4 | 5 => self.device(Dev::Button { n: detail, down: kind == 4 }),
                    6 => {
                        let (x, y) = if detail == 1 { (self.input.x + x, self.input.y + y) } else { (x, y) };
                        let (x, y) = (x.clamp(0, self.screen.w - 1), y.clamp(0, self.screen.h - 1));
                        let _ = root;
                        let top = self.top_at(x, y);
                        self.device(Dev::Motion { win: top, x, y });
                        self.host.send(HostCmd::Warp(x, y));
                    }
                    v => return Err(XErr(BAD_VALUE, v as u32)),
                }
            }
            3 => {}
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    // ------------------------------------------------------------ DOUBLE-BUFFER

    fn window_buffer(&self, w: u32) -> Pixmap {
        let w = &self.wins[&w];
        Pixmap { s: Surface::shared(w.w, w.h, w.depth) }
    }
    /// The second buffers follow the size of their window.
    pub fn resize_buffers(&mut self, w: u32) {
        for b in self.ext.buffers.iter().filter(|b| *b.1 == w).map(|b| *b.0).collect::<Vec<_>>() {
            let new = self.window_buffer(w);
            if let Some(old) = self.pixmaps.get(&b) {
                let all = new.s.lock().unwrap().bounds();
                let px = old.s.lock().unwrap().read(&all);
                new.s.lock().unwrap().px = px;
            }
            self.pixmaps.insert(b, new);
        }
    }

    fn buffer_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u8(1).u8(0);
            }),
            1 => {
                let (w, id) = (self.win_arg(r)?, r.u32()?);
                self.fresh(c, id)?;
                let p = self.window_buffer(w);
                self.pixmaps.insert(id, p);
                self.ext.buffers.insert(id, w);
            }
            2 => {
                let id = r.u32()?;
                self.ext.buffers.remove(&id).ok_or(XErr(ERR_DBE, id))?;
                self.pixmaps.remove(&id);
            }
            3 => {
                let n = r.u32()?;
                for _ in 0..n {
                    let (w, how) = (self.win_arg(r)?, r.u8()?);
                    r.skip(3)?;
                    let Some(b) = self.ext.buffers.iter().find(|b| *b.1 == w).map(|b| *b.0) else { return Err(XErr(BAD_MATCH, w)) };
                    let back = self.pixmaps[&b].s.clone();
                    // Swapped: what was shown goes to the back.
                    let shown = if how == 3 { self.read_window(w) } else { None };
                    let all = back.lock().unwrap().bounds();
                    let px = back.lock().unwrap().px.clone();
                    self.show_pixels(w, all, &px);
                    let mut g = back.lock().unwrap();
                    match (how, shown) {
                        (3, Some(px)) if px.len() == g.px.len() => g.px = px,
                        (1, _) => {
                            let p = match self.wins[&w].back {
                                Back::Pixel(p) => p,
                                _ => 0,
                            };
                            g.px.fill(p);
                        }
                        _ => {}
                    }
                }
            }
            4 | 5 => {}
            6 => {
                let n = r.u32()?.max(1);
                self.reply(c, 0, |r| {
                    r.u32(n).zero(20);
                    for _ in 0..n {
                        r.u32(2);
                        for (v, d) in [(VIS24, 24), (VIS32, 32)] {
                            r.u32(v).u8(d).u8(0).u16(0);
                        }
                    }
                });
            }
            7 => {
                let id = r.u32()?;
                let w = self.ext.buffers.get(&id).copied().unwrap_or(0);
                self.reply(c, 0, |r| {
                    r.u32(w);
                });
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    // ------------------------------------------------------------ Present

    fn present_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u32(1).u32(2);
            }),
            1 => {
                let w = self.win_arg(r)?;
                let (pixmap, serial) = (r.u32()?, r.u32()?);
                let (valid, update) = (r.u32()?, r.u32()?);
                let (x, y) = (r.i16()?, r.i16()?);
                r.skip(4)?;
                let (_wait, idle) = (r.u32()?, r.u32()?);
                let s = self.pixmaps.get(&pixmap).ok_or(XErr(BAD_PIXMAP, pixmap))?.s.clone();
                let _ = valid;
                let (all, px) = {
                    let s = s.lock().unwrap();
                    (s.bounds(), s.px.clone())
                };
                match self.ext.regions.get(&update).cloned() {
                    Some(u) => {
                        for q in &u.rects {
                            let q = q.and(&all);
                            let part = s.lock().unwrap().read(&q);
                            self.show_pixels(w, q.at(x, y), &part);
                        }
                    }
                    None => self.show_pixels(w, all.at(x, y), &px),
                }
                if let Some(f) = self.ext.fences.get_mut(&idle) {
                    *f = true;
                }
                self.ext.present_serial += 1;
                let (ust, msc) = (self.now() as u64 * 1000, self.ext.present_serial);
                for (eid, client) in self.present_watchers(w, 2) {
                    self.send_long(client, PRESENT, 1, |r| {
                        r.u8(0).u8(0).u32(eid).u32(w).u32(serial).u32((ust >> 32) as u32).u32(ust as u32).u32((msc >> 32) as u32).u32(msc as u32);
                    });
                }
                for (eid, client) in self.present_watchers(w, 4) {
                    self.send_long(client, PRESENT, 2, |r| {
                        r.u16(0).u32(eid).u32(w).u32(serial).u32(pixmap).u32(idle);
                    });
                }
            }
            2 => {
                let (w, serial) = (self.win_arg(r)?, r.u32()?);
                r.skip(4)?;
                let target = (r.u32()? as u64) << 32 | r.u32()? as u64;
                let msc = target.max(self.ext.present_serial);
                let ust = self.now() as u64 * 1000;
                for (eid, client) in self.present_watchers(w, 2) {
                    self.send_long(client, PRESENT, 1, |r| {
                        r.u8(1).u8(0).u32(eid).u32(w).u32(serial).u32((ust >> 32) as u32).u32(ust as u32).u32((msc >> 32) as u32).u32(msc as u32);
                    });
                }
            }
            3 => {
                let (eid, w, mask) = (r.u32()?, self.win_arg(r)?, r.u32()?);
                if mask == 0 {
                    self.ext.watch_present.remove(&eid);
                } else {
                    self.ext.watch_present.insert(eid, (c, w, mask));
                }
            }
            4 => self.reply(c, 0, |r| {
                r.u32(0);
            }),
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
    fn present_watchers(&self, w: u32, mask: u32) -> Vec<(u32, u32)> {
        self.ext.watch_present.iter().filter(|(_, v)| v.1 == w && v.2 & mask != 0).map(|(e, v)| (*e, v.0)).collect()
    }

    pub fn send_ev(&mut self, to: &[u32], e: &Ev) {
        to.iter().for_each(|c| self.send(*c, e));
    }
}
