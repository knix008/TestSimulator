//! XFIXES (regions, cursors, watching the clipboard), DAMAGE (what changed) and Composite.
use crate::event::Ev;
use crate::ext::*;
use crate::gfx::Target;
use crate::host::HostCmd;
use crate::region::{Rect, Region};
use crate::server::*;
use crate::surface::SurfRef;
use crate::wire::*;
use std::rc::Rc;
use std::sync::Arc;

pub struct Damage {
    pub drawable: u32,
    /// The pixels of a pixmap that is watched: pictures of it paint on the same ones.
    pixmap: Option<SurfRef>,
    level: u8,
    parts: Region,
}

fn rects(r: &mut Rd) -> XResult<Region> {
    let mut v = vec![];
    while r.left() >= 8 {
        v.push(Rect::new(r.i16()?, r.i16()?, r.d16()?, r.d16()?));
    }
    Ok(Region::of(v))
}
fn put_rect(r: &mut Reply, q: &Rect) {
    r.i16(q.x).i16(q.y).d16(q.w).d16(q.h);
}

impl Server {
    fn region(&self, id: u32) -> XResult<Region> {
        self.ext.regions.get(&id).cloned().ok_or(XErr(ERR_XFIXES, id))
    }

    /// Tells the watchers of a selection who owns it now (kind 0), or that its owner went (1, 2).
    pub fn selection_changed(&mut self, sel: u32, owner: u32, kind: u8, time: u32) {
        let now = self.now();
        let to: Vec<(u32, u32)> = self.ext.watch_selection.iter().filter(|(k, m)| k.2 == sel && *m >> kind & 1 == 1).map(|(k, _)| (k.0, k.1)).collect();
        for (c, w) in to {
            self.send(c, &Ev::new(EV_XFIXES, kind).u32(w).u32(owner).u32(sel).u32(now).u32(time));
        }
    }

    pub fn cursor_changed(&mut self) {
        self.ext.cursor_serial += 1;
        let (serial, now) = (self.ext.cursor_serial, self.now());
        for (c, w) in self.ext.watch_cursor.clone() {
            self.send(c, &Ev::new(EV_XFIXES + 1, 0).u32(w).u32(serial).u32(now).u32(0));
        }
    }

    pub fn xfixes_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u32(5).u32(0);
            }),
            1 => {
                let mode = r.u8()?;
                r.skip(3)?;
                self.change_save_set(c, mode, r)?;
            }
            2 => {
                let (w, sel, mask) = (self.win_arg(r)?, r.u32()?, r.u32()?);
                if mask == 0 {
                    self.ext.watch_selection.remove(&(c, w, sel));
                } else {
                    self.ext.watch_selection.insert((c, w, sel), mask);
                }
            }
            3 => {
                let (w, mask) = (self.win_arg(r)?, r.u32()?);
                self.ext.watch_cursor.retain(|k| *k != (c, w));
                if mask != 0 {
                    self.ext.watch_cursor.push((c, w));
                }
            }
            4 | 25 => {
                let d = self.input.cursor_def();
                let (x, y, serial) = (self.input.x, self.input.y, self.ext.cursor_serial);
                self.reply(c, 0, |r| {
                    r.i16(x).i16(y).d16(d.w).d16(d.h).d16(d.hot.0).d16(d.hot.1).u32(serial);
                    if minor == 25 {
                        r.u32(0).u16(0).u16(0);
                    } else {
                        r.zero(8);
                    }
                    for p in &d.argb {
                        let a = p >> 24;
                        r.u32(crate::blend::mul(p & 0xff_ffff | 0xff00_0000, a));
                    }
                });
            }
            5 | 6 | 7 | 8 | 9 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let new = match minor {
                    5 => rects(r)?,
                    6 => {
                        let p = r.u32()?;
                        let s = self.pixmaps.get(&p).ok_or(XErr(BAD_PIXMAP, p))?.s.lock().unwrap();
                        Region::of_bitmap(s.w, s.h, |x, y| s.get(x, y) != 0)
                    }
                    7 => {
                        let (w, kind) = (self.win_arg(r)?, r.u8()?);
                        let w = &self.wins[&w];
                        let shape = if kind == 1 { &w.clipping } else { &w.bounding };
                        let b = if kind == 1 { 0 } else { w.bw };
                        shape.clone().unwrap_or(Region::rect(Rect::new(-b, -b, w.w + 2 * b, w.h + 2 * b)))
                    }
                    8 => {
                        let g = r.u32()?;
                        let g = self.gcs.get(&g).ok_or(XErr(BAD_GC, g))?;
                        g.clip.as_ref().map(|k| (**k).clone()).ok_or(XErr(BAD_MATCH, id))?
                    }
                    _ => {
                        let p = r.u32()?;
                        let p = self.ext.pictures.get(&p).ok_or(XErr(ERR_RENDER + 1, p))?;
                        p.clip.as_ref().map(|k| (**k).clone()).ok_or(XErr(BAD_MATCH, id))?
                    }
                };
                self.ext.regions.insert(id, new);
            }
            10 => {
                let id = r.u32()?;
                self.ext.regions.remove(&id).ok_or(XErr(ERR_XFIXES, id))?;
            }
            11 => {
                let id = r.u32()?;
                self.region(id)?;
                let new = rects(r)?;
                self.ext.regions.insert(id, new);
            }
            12 => {
                let new = self.region(r.u32()?)?;
                let to = r.u32()?;
                self.region(to)?;
                self.ext.regions.insert(to, new);
            }
            13..=15 => {
                let (a, b, to) = (self.region(r.u32()?)?, self.region(r.u32()?)?, r.u32()?);
                self.region(to)?;
                let new = match minor {
                    13 => a.or(&b),
                    14 => a.and(&b),
                    _ => a.minus(&b),
                };
                self.ext.regions.insert(to, new);
            }
            16 => {
                let a = self.region(r.u32()?)?;
                let all = Rect::new(r.i16()?, r.i16()?, r.d16()?, r.d16()?);
                let to = r.u32()?;
                self.region(to)?;
                self.ext.regions.insert(to, Region::rect(all).minus(&a));
            }
            17 => {
                let id = r.u32()?;
                let new = self.region(id)?.at(r.i16()?, r.i16()?);
                self.ext.regions.insert(id, new);
            }
            18 => {
                let (a, to) = (self.region(r.u32()?)?, r.u32()?);
                self.region(to)?;
                self.ext.regions.insert(to, Region::rect(a.bounds()));
            }
            19 => {
                let a = self.region(r.u32()?)?;
                self.reply(c, 0, |r| {
                    put_rect(r, &a.bounds());
                    r.zero(16);
                    a.rects.iter().for_each(|q| put_rect(r, q));
                });
            }
            20 => {
                let (g, id) = (r.u32()?, r.u32()?);
                let (x, y) = (r.i16()?, r.i16()?);
                let clip = if id == 0 { None } else { Some(Rc::new(self.region(id)?)) };
                let mut gc = (**self.gcs.get(&g).ok_or(XErr(BAD_GC, g))?).clone();
                (gc.clip, gc.cx, gc.cy) = (clip, x, y);
                self.gcs.insert(g, Rc::new(gc));
            }
            21 => {
                let (w, kind) = (self.win_arg(r)?, r.u8()?);
                r.skip(3)?;
                let (x, y) = (r.i16()?, r.i16()?);
                let id = r.u32()?;
                let shape = if id == 0 { None } else { Some(self.region(id)?.at(x, y)) };
                self.set_shape(w, kind.min(2), shape);
            }
            22 => {
                let (p, id) = (r.u32()?, r.u32()?);
                let (x, y) = (r.i16()?, r.i16()?);
                let clip = if id == 0 { None } else { Some(Rc::new(self.region(id)?)) };
                let mut pic = (**self.ext.pictures.get(&p).ok_or(XErr(ERR_RENDER + 1, p))?).clone();
                (pic.clip, pic.cx, pic.cy) = (clip, x, y);
                self.ext.pictures.insert(p, Rc::new(pic));
            }
            23 => {}
            24 => self.reply(c, 0, |r| {
                r.u32(0).u16(0);
            }),
            26 => {
                let (src, dst) = (r.u32()?, r.u32()?);
                let new = self.cursors.get(&src).ok_or(XErr(BAD_CURSOR, src))?.clone();
                let old = self.cursors.insert(dst, new.clone()).ok_or(XErr(BAD_CURSOR, dst))?;
                self.wins.values_mut().filter(|w| w.cursor.as_ref().is_some_and(|c| Rc::ptr_eq(c, &old))).for_each(|w| w.cursor = Some(new.clone()));
                self.update_cursor();
            }
            27 => {}
            28 => {
                let (a, to) = (self.region(r.u32()?)?, r.u32()?);
                self.region(to)?;
                let (l, rr, t, b) = (r.d16()?, r.d16()?, r.d16()?, r.d16()?);
                let new = Region::of(a.rects.iter().map(|q| Rect::new(q.x - l, q.y - t, q.w + l + rr, q.h + t + b)));
                self.ext.regions.insert(to, new);
            }
            29 | 30 => {
                self.win_arg(r)?;
                let n = self.ext.hidden_by.entry(c).or_default();
                *n = if minor == 29 { *n + 1 } else { n.saturating_sub(1) };
                self.update_cursor();
            }
            // Barriers for the pointer: the pointer belongs to the whole computer, it is not held back.
            31 | 32 => {}
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    // ------------------------------------------------------------ DAMAGE

    /// Something was painted on a window or a pixmap: `r` in the coordinates of its surface.
    pub fn painted(&mut self, t: &Target, r: Rect) {
        if t.top != 0 {
            return self.damage(t.top, r);
        }
        if r.empty() || self.ext.damages.is_empty() {
            return;
        }
        let r = r.and(&t.size);
        let hit: Vec<(u32, u32)> = self.ext.damages.iter().filter(|(_, d)| d.pixmap.as_ref().is_some_and(|s| Arc::ptr_eq(s, &t.s))).map(|(id, d)| (*id, d.drawable)).collect();
        for (id, d) in hit {
            self.add_damage(id, d, r);
        }
    }

    /// Something was painted: `r` in the coordinates of a top-level window's surface.
    pub fn damaged(&mut self, top: u32, r: Rect) {
        if self.ext.damages.is_empty() {
            return;
        }
        let hit: Vec<(u32, u32, Rect)> = self
            .ext
            .damages
            .iter()
            .filter_map(|(id, d)| {
                if d.drawable == ROOT {
                    let w = self.wins.get(&top)?;
                    let at = if top == ROOT { r } else { r.at(w.x, w.y) };
                    return Some((*id, ROOT, at));
                }
                let w = self.wins.get(&d.drawable).filter(|_| self.top_of(d.drawable) == Some(top))?;
                let q = r.at(-w.ax, -w.ay).and(&Rect::new(-w.bw, -w.bw, w.w + 2 * w.bw, w.h + 2 * w.bw));
                (!q.empty()).then_some((*id, d.drawable, q))
            })
            .collect();
        for (id, w, q) in hit {
            self.add_damage(id, w, q);
        }
    }

    fn add_damage(&mut self, id: u32, w: u32, q: Rect) {
        let (gw, gh) = match self.pixmaps.get(&w) {
            Some(p) => p.s.lock().map_or((0, 0), |s| (s.w, s.h)),
            None => self.wins.get(&w).map_or((0, 0), |w| (w.w, w.h)),
        };
        let origin = if self.wins.contains_key(&w) { self.origin(w) } else { (0, 0) };
        let now = self.now();
        let Some(d) = self.ext.damages.get_mut(&id) else { return };
        let was = d.parts.clone();
        let fresh = Region::rect(q).minus(&was);
        d.parts = if was.rects.len() > 40 { Region::rect(was.bounds().join(&q)) } else { was.or(&Region::rect(q)) };
        let (level, all) = (d.level, d.parts.bounds());
        let tell: Vec<Rect> = match level {
            0 => vec![q],
            1 => fresh.rects,
            2 if all != was.bounds() => vec![all],
            3 if was.empty() => vec![all],
            _ => vec![],
        };
        let n = tell.len();
        for (i, t) in tell.iter().enumerate() {
            let more = if i + 1 < n { 0x80 } else { 0 };
            let e = Ev::new(EV_DAMAGE, level | more).u32(w).u32(id).u32(now).i16(t.x).i16(t.y).d16(t.w).d16(t.h).i16(origin.0).i16(origin.1).d16(gw).d16(gh);
            self.send(Self::owner_of(id), &e);
        }
    }

    pub fn damage_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u32(1).u32(1);
            }),
            1 => {
                let (id, d, level) = (r.u32()?, r.u32()?, r.u8()?);
                self.fresh(c, id)?;
                self.drawable_depth(d)?;
                if level > 3 {
                    return Err(XErr(BAD_VALUE, level as u32));
                }
                self.ext.damages.insert(id, Damage { drawable: d, pixmap: self.pixmaps.get(&d).map(|p| p.s.clone()), level, parts: Region::default() });
                // A window that is seen counts as damaged from the start.
                if let Some(w) = self.wins.get(&d).filter(|w| w.mapped) {
                    let all = Rect::new(0, 0, w.w, w.h);
                    self.add_damage(id, d, all);
                }
            }
            2 => {
                let id = r.u32()?;
                self.ext.damages.remove(&id).ok_or(XErr(ERR_DAMAGE, id))?;
            }
            3 => {
                let (id, repair, parts) = (r.u32()?, r.u32()?, r.u32()?);
                let cut = if repair == 0 { None } else { Some(self.region(repair)?) };
                let d = self.ext.damages.get_mut(&id).ok_or(XErr(ERR_DAMAGE, id))?;
                let repaired = cut.as_ref().map_or(d.parts.clone(), |k| d.parts.and(k));
                d.parts = cut.map_or(Region::default(), |k| d.parts.minus(&k));
                let (left, w) = (d.parts.bounds(), d.drawable);
                if parts != 0 {
                    self.region(parts)?;
                    self.ext.regions.insert(parts, repaired);
                }
                if !left.empty() {
                    let d = self.ext.damages.get_mut(&id).unwrap();
                    let rest = std::mem::take(&mut d.parts);
                    rest.rects.into_iter().for_each(|q| self.add_damage(id, w, q));
                }
            }
            4 => {
                let (d, parts) = (r.u32()?, self.region(r.u32()?)?);
                for id in self.ext.damages.iter().filter(|x| x.1.drawable == d).map(|x| *x.0).collect::<Vec<_>>() {
                    parts.rects.iter().for_each(|q| self.add_damage(id, d, *q));
                }
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    // ------------------------------------------------------------ Composite

    /// Every top-level window has its own pixels anyway, so redirecting changes nothing.
    pub fn composite_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u32(0).u32(4);
            }),
            1..=4 => {
                self.win_arg(r)?;
            }
            5 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let w = self.win_arg(r)?;
                let w = &self.wins[&w];
                let all = Region::rect(Rect::new(-w.bw, -w.bw, w.w + 2 * w.bw, w.h + 2 * w.bw));
                self.ext.regions.insert(id, all);
            }
            6 => {
                let (w, id) = (self.win_arg(r)?, r.u32()?);
                self.fresh(c, id)?;
                if !self.viewable(w) {
                    return Err(XErr(BAD_MATCH, w));
                }
                let s = match &self.wins[&w].surface {
                    Some(s) => s.clone(),
                    None => {
                        let win = &self.wins[&w];
                        let s = crate::surface::Surface::shared(win.w, win.h, win.depth);
                        if let Some(px) = self.read_window(w) {
                            s.lock().unwrap().px = px;
                        }
                        s
                    }
                };
                self.pixmaps.insert(id, Pixmap { s });
            }
            7 => {
                self.win_arg(r)?;
                self.reply(c, 0, |r| {
                    r.u32(ROOT);
                });
            }
            8 => {}
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }

    /// Programs may hide the cursor while they have the pointer.
    pub fn cursor_hidden(&self) -> bool {
        self.ext.hidden_by.values().any(|n| *n > 0)
    }
    pub fn bell(&mut self, volume: i32) {
        self.host.send(HostCmd::Bell(volume));
    }
}
