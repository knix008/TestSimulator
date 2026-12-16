//! RANDR and Xinerama: the monitors of this computer, as programs see them, and changes of the screen.
use crate::event::Ev;
use crate::ext::*;
use crate::host::{Monitor, Screen};
use crate::region::Rect;
use crate::server::*;
use crate::window::Change;
use crate::wire::*;

const CRTC: u32 = 0x1000;
const OUTPUT: u32 = 0x1100;
const MODE: u32 = 0x1200;

const ERR_OUTPUT: u8 = ERR_RANDR;
const ERR_CRTC: u8 = ERR_RANDR + 1;

impl Server {
    /// At least one monitor: the whole screen when the host names none.
    fn screens(&self) -> Vec<Monitor> {
        if !self.monitors.is_empty() {
            return self.monitors.clone();
        }
        vec![Monitor { name: "screen".into(), at: Rect::new(0, 0, self.screen.w, self.screen.h), work: Rect::new(0, 0, self.screen.w, self.screen.h), primary: true }]
    }
    fn mm(&self, px: i32) -> i32 {
        (px * 254 + self.screen.dpi * 5) / (self.screen.dpi * 10)
    }
    /// The different sizes of the monitors are the modes.
    fn modes(&self) -> Vec<(i32, i32)> {
        let mut v = vec![];
        for m in self.screens() {
            if !v.contains(&(m.at.w, m.at.h)) {
                v.push((m.at.w, m.at.h));
            }
        }
        v
    }
    fn mode_of(&self, m: &Monitor) -> u32 {
        MODE + self.modes().iter().position(|s| *s == (m.at.w, m.at.h)).unwrap_or(0) as u32
    }

    /// The computer's screen changed: another size, or other monitors.
    pub fn screen_changed(&mut self, screen: Screen, monitors: Vec<Monitor>) {
        if self.screen == screen && self.monitors == monitors {
            return;
        }
        let resized = (self.screen.w, self.screen.h) != (screen.w, screen.h);
        (self.screen, self.monitors) = (screen, monitors);
        self.screen_time = self.now();
        if resized {
            if self.rooted {
                let n = Change { x: 0, y: 0, w: screen.w, h: screen.h, bw: 0, stack: None, by_host: true };
                self.configure(ROOT, n);
            } else {
                let w = self.wins.get_mut(&ROOT).unwrap();
                (w.w, w.h) = (screen.w, screen.h);
                let e = Ev::new(22, 0).u32(ROOT).u32(ROOT).u32(0).i16(0).i16(0).d16(screen.w).d16(screen.h).d16(0).u8(0);
                self.deliver(ROOT, crate::event::STRUCTURE, &e);
            }
        }
        self.publish_work_area();
        let (t, mmw, mmh) = (self.screen_time, self.mm(screen.w), self.mm(screen.h));
        let all = self.screens();
        for ((c, w), mask) in self.ext.watch_screen.clone() {
            if mask & 1 != 0 {
                self.send(c, &Ev::new(EV_RANDR, 1).u32(t).u32(t).u32(ROOT).u32(w).d16(0).d16(0).d16(screen.w).d16(screen.h).d16(mmw).d16(mmh));
            }
            for (i, m) in all.iter().enumerate() {
                let (i, mode) = (i as u32, self.mode_of(m));
                if mask & 2 != 0 {
                    self.send(c, &Ev::new(EV_RANDR + 1, 0).u32(t).u32(w).u32(CRTC + i).u32(mode).d16(1).d16(0).i16(m.at.x).i16(m.at.y).d16(m.at.w).d16(m.at.h));
                }
                if mask & 4 != 0 {
                    self.send(c, &Ev::new(EV_RANDR + 1, 1).u32(t).u32(t).u32(w).u32(OUTPUT + i).u32(CRTC + i).u32(mode).d16(1).u8(0).u8(0));
                }
            }
        }
    }

    pub fn randr_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        let all = self.screens();
        let t = self.screen_time;
        let nth = |id: u32, base: u32, err: u8| -> XResult<usize> { (id >= base && ((id - base) as usize) < all.len()).then(|| (id - base) as usize).ok_or(XErr(err, id)) };
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u32(1).u32(5);
            }),
            // Programs do not change the computer's screen.
            2 => self.reply(c, 3, |r| {
                r.u32(t).u32(t).u32(ROOT);
            }),
            4 => {
                let (w, mask) = (self.win_arg(r)?, r.u16()?);
                if mask == 0 {
                    self.ext.watch_screen.remove(&(c, w));
                } else {
                    self.ext.watch_screen.insert((c, w), mask);
                }
            }
            5 => {
                let s = self.screen;
                let (mw, mh) = (self.mm(s.w), self.mm(s.h));
                self.reply(c, 1, |r| {
                    r.u32(ROOT).u32(t).u32(t).u16(1).u16(0).u16(1).u16(60).u16(2).u16(0);
                    r.d16(s.w).d16(s.h).d16(mw).d16(mh).u16(1).u16(60);
                });
            }
            6 => self.reply(c, 0, |r| {
                r.u16(8).u16(8).u16(32767).u16(32767);
            }),
            7 | 12..=14 | 17..=19 | 24 | 26 | 30 | 43 | 44 => {}
            8 | 25 => {
                let modes = self.modes();
                self.reply(c, 0, |r| {
                    let names: Vec<String> = modes.iter().map(|m| format!("{}x{}", m.0, m.1)).collect();
                    r.u32(t).u32(t).u16(all.len() as u16).u16(all.len() as u16).u16(modes.len() as u16).u16(names.iter().map(|n| n.len() as u16).sum()).zero(8);
                    (0..all.len() as u32).for_each(|i| {
                        r.u32(CRTC + i);
                    });
                    (0..all.len() as u32).for_each(|i| {
                        r.u32(OUTPUT + i);
                    });
                    for (i, (w, h)) in modes.iter().enumerate() {
                        // 60 pictures a second, without any blanking.
                        r.u32(MODE + i as u32).d16(*w).d16(*h).u32((w * h * 60) as u32).d16(*w).d16(*w).d16(*w).u16(0).d16(*h).d16(*h).d16(*h).u16(names[i].len() as u16).u32(0);
                    }
                    names.iter().for_each(|n| {
                        r.bytes(n.as_bytes());
                    });
                });
            }
            9 => {
                let i = nth(r.u32()?, OUTPUT, ERR_OUTPUT)?;
                let m = &all[i];
                let (mode, mw, mh) = (self.mode_of(m), self.mm(m.at.w), self.mm(m.at.h));
                self.reply(c, 0, |r| {
                    r.u32(t).u32(CRTC + i as u32).u32(mw as u32).u32(mh as u32).u8(0).u8(0).u16(1).u16(1).u16(1).u16(0).u16(m.name.len() as u16);
                    r.u32(CRTC + i as u32).u32(mode).bytes(m.name.as_bytes());
                });
            }
            10 => self.reply(c, 0, |r| {
                r.u16(0);
            }),
            11 => return Err(XErr(BAD_NAME, 0)),
            15 => self.reply(c, 0, |_| {}),
            20 => {
                let i = nth(r.u32()?, CRTC, ERR_CRTC)?;
                let m = &all[i];
                let mode = self.mode_of(m);
                self.reply(c, 0, |r| {
                    r.u32(t).i16(m.at.x).i16(m.at.y).d16(m.at.w).d16(m.at.h).u32(mode).u16(1).u16(1).u16(1).u16(1);
                    r.u32(OUTPUT + i as u32).u32(OUTPUT + i as u32);
                });
            }
            21 => self.reply(c, 3, |r| {
                r.u32(t);
            }),
            22 => self.reply(c, 0, |r| {
                r.u16(256);
            }),
            23 => self.reply(c, 0, |r| {
                r.u16(256).zero(22);
                for _ in 0..3 {
                    (0..256u16).for_each(|v| {
                        r.u16(v * 257);
                    });
                }
            }),
            27 => self.reply(c, 0, |r| {
                let same = |r: &mut Reply| {
                    for i in 0..9 {
                        r.u32(if i % 4 == 0 { 65536 } else { 0 });
                    }
                };
                same(r);
                r.u8(0).zero(3);
                same(r);
                r.zero(12);
            }),
            28 => self.reply(c, 0, |r| {
                r.u32(t).zero(24);
            }),
            29 => self.reply(c, 0, |r| {
                r.u32(t);
            }),
            31 => {
                let i = all.iter().position(|m| m.primary).unwrap_or(0) as u32;
                self.reply(c, 0, |r| {
                    r.u32(OUTPUT + i);
                });
            }
            32 => self.reply(c, 0, |r| {
                r.u32(t).u16(0);
            }),
            42 => {
                let names: Vec<u32> = all.iter().map(|m| self.atom(&m.name)).collect();
                let sizes: Vec<(i32, i32)> = all.iter().map(|m| (self.mm(m.at.w), self.mm(m.at.h))).collect();
                self.reply(c, 0, |r| {
                    r.u32(t).u32(all.len() as u32).u32(all.len() as u32).zero(12);
                    for (i, m) in all.iter().enumerate() {
                        r.u32(names[i]).u8(m.primary as u8).u8(1).u16(1).i16(m.at.x).i16(m.at.y).d16(m.at.w).d16(m.at.h).u32(sizes[i].0 as u32).u32(sizes[i].1 as u32).u32(OUTPUT + i as u32);
                    }
                });
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    pub fn xinerama_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        let all = self.screens();
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u16(1).u16(1);
            }),
            1 => self.reply(c, 1, |r| {
                r.u32(ROOT);
            }),
            2 => self.reply(c, all.len() as u8, |r| {
                r.u32(ROOT);
            }),
            3 => {
                r.skip(4)?;
                let n = r.u32()?;
                let m = all.get(n as usize).ok_or(XErr(BAD_VALUE, n))?.at;
                self.reply(c, 0, |r| {
                    r.u32(m.w as u32).u32(m.h as u32).u32(ROOT).u32(n);
                });
            }
            4 => self.reply(c, 0, |r| {
                r.u32(1);
            }),
            5 => {
                // The first one is the main monitor.
                let mut all = all;
                all.sort_by_key(|m| !m.primary);
                self.reply(c, 0, |r| {
                    r.u32(all.len() as u32).zero(20);
                    all.iter().for_each(|m| {
                        r.i16(m.at.x).i16(m.at.y).d16(m.at.w).d16(m.at.h);
                    });
                });
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
}
