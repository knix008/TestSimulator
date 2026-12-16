//! The SHAPE extension: windows that are not rectangles.
use crate::event::*;
use crate::host::HostCmd;
use crate::region::{Rect, Region};
use crate::server::*;
use crate::wire::*;

impl Server {
    /// The shape that counts when none is set: the whole window, with its border for the outline.
    fn plain_shape(&self, w: u32, kind: u8) -> Region {
        let w = &self.wins[&w];
        let b = if kind == 0 { w.bw } else { 0 };
        Region::rect(Rect::new(-b, -b, w.w + 2 * b, w.h + 2 * b))
    }
    fn shape_of(&self, w: u32, kind: u8) -> Option<Region> {
        let w = &self.wins[&w];
        match kind {
            0 => w.bounding.clone(),
            1 => w.clipping.clone(),
            _ => w.touch.clone(),
        }
    }

    pub fn set_shape(&mut self, w: u32, kind: u8, new: Option<Region>) {
        self.change(w, |s| {
            let win = s.wins.get_mut(&w).unwrap();
            *(match kind {
                0 => &mut win.bounding,
                1 => &mut win.clipping,
                _ => &mut win.touch,
            }) = new.clone();
        });
        let b = new.as_ref().map_or(self.plain_shape(w, kind).bounds(), |r| r.bounds());
        let e = Ev::new(SHAPE_EVENT, kind).u32(w).i16(b.x).i16(b.y).d16(b.w).d16(b.h).u32(self.now()).u8(new.is_some() as u8);
        for c in self.wins[&w].shape_watch.clone() {
            self.send(c, &e);
        }
        if kind == 0 && self.is_top(w) && self.wins[&w].mapped {
            let shape = self.top_shape(w);
            self.host.send(HostCmd::Shape(w, shape));
        }
        self.repick();
    }

    fn combine(&mut self, w: u32, kind: u8, op: u8, with: Option<Region>) -> XResult {
        let Some(with) = with else {
            if op == 0 {
                self.set_shape(w, kind, None);
            }
            return Ok(());
        };
        let old = self.shape_of(w, kind).unwrap_or_else(|| self.plain_shape(w, kind));
        let new = match op {
            0 => with,
            1 => old.or(&with),
            2 => old.and(&with),
            3 => old.minus(&with),
            4 => with.minus(&old),
            v => return Err(XErr(BAD_VALUE, v as u32)),
        };
        self.set_shape(w, kind, Some(new));
        Ok(())
    }

    pub fn shape_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        let kind_ok = |k: u8| if k > 2 { Err(XErr(BAD_VALUE, k as u32)) } else { Ok(k) };
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u16(1).u16(1);
            }),
            1 | 2 => {
                let (op, kind) = (r.u8()?, kind_ok(r.u8()?)?);
                r.skip(2)?;
                let w = self.win_arg(r)?;
                let (x, y) = (r.i16()?, r.i16()?);
                let with = if minor == 1 {
                    let mut v = vec![];
                    while r.left() >= 8 {
                        v.push(Rect::new(r.i16()? + x, r.i16()? + y, r.d16()?, r.d16()?));
                    }
                    Some(Region::of(v))
                } else {
                    match r.u32()? {
                        0 => None,
                        p => {
                            let s = self.pixmaps.get(&p).ok_or(XErr(BAD_PIXMAP, p))?.s.lock().unwrap();
                            if s.depth != 1 {
                                return Err(XErr(BAD_MATCH, p));
                            }
                            Some(Region::of_bitmap(s.w, s.h, |x, y| s.get(x, y) != 0).at(x, y))
                        }
                    }
                };
                self.combine(w, kind, op, with)?;
            }
            3 => {
                let (op, kind, src_kind) = (r.u8()?, kind_ok(r.u8()?)?, kind_ok(r.u8()?)?);
                r.skip(1)?;
                let w = self.win_arg(r)?;
                let (x, y) = (r.i16()?, r.i16()?);
                let src = self.win_arg(r)?;
                let with = self.shape_of(src, src_kind).unwrap_or_else(|| self.plain_shape(src, src_kind)).at(x, y);
                self.combine(w, kind, op, Some(with))?;
            }
            4 => {
                let kind = kind_ok(r.u8()?)?;
                r.skip(3)?;
                let w = self.win_arg(r)?;
                let (x, y) = (r.i16()?, r.i16()?);
                if let Some(s) = self.shape_of(w, kind) {
                    self.set_shape(w, kind, Some(s.at(x, y)));
                }
            }
            5 => {
                let w = self.win_arg(r)?;
                let (b, k) = (self.shape_of(w, 0), self.shape_of(w, 1));
                let (rb, rk) = (b.clone().unwrap_or(self.plain_shape(w, 0)).bounds(), k.clone().unwrap_or(self.plain_shape(w, 1)).bounds());
                self.reply(c, 0, |r| {
                    r.u8(b.is_some() as u8).u8(k.is_some() as u8).u16(0);
                    for q in [rb, rk] {
                        r.i16(q.x).i16(q.y).d16(q.w).d16(q.h);
                    }
                });
            }
            6 => {
                let w = self.win_arg(r)?;
                let on = r.u8()?;
                let watch = &mut self.wins.get_mut(&w).unwrap().shape_watch;
                watch.retain(|o| *o != c);
                if on != 0 {
                    watch.push(c);
                }
            }
            7 => {
                let w = self.win_arg(r)?;
                let on = self.wins[&w].shape_watch.contains(&c);
                self.reply(c, on as u8, |_| {});
            }
            8 => {
                let w = self.win_arg(r)?;
                let kind = kind_ok(r.u8()?)?;
                let rects = self.shape_of(w, kind).unwrap_or_else(|| self.plain_shape(w, kind)).rects;
                self.reply(c, 0, |r| {
                    r.u32(rects.len() as u32).zero(20);
                    for q in &rects {
                        r.i16(q.x).i16(q.y).d16(q.w).d16(q.h);
                    }
                });
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
}
