//! The window tree: creating, mapping, moving and shaping windows, and what becomes visible by it.
//! Every top-level window has a surface of its own, so only windows inside the same one hide each other.
use crate::event::*;
use crate::host::{HostCmd, TopInfo};
use crate::region::{Rect, Region};
use crate::server::*;
use crate::surface::{self, Op, Src, Surface};
use crate::wire::*;
use std::collections::HashMap;
use std::rc::Rc;

/// The largest surface of a window.
const MAX_SIDE: i32 = 32767;
const MAX_AREA: i32 = 1 << 26;

struct Before {
    clip: Rc<Region>,
    edge: Rc<Region>,
    ax: i32,
    ay: i32,
    w: i32,
    h: i32,
    bw: i32,
}

/// How far content moves when its window grows by (dw, dh), for a gravity from 1 (top left) to 9.
fn pull(gravity: u8, dw: i32, dh: i32) -> (i32, i32) {
    let g = gravity.clamp(1, 9) as i32 - 1;
    if gravity == 10 {
        return (0, 0);
    }
    (dw * (g % 3) / 2, dh * (g / 3) / 2)
}

pub struct Change {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub bw: i32,
    pub stack: Option<(u32, u8)>,
    /// The change comes from the computer's window: it needs no echo.
    pub by_host: bool,
}

impl Server {
    pub fn make_root(&mut self) {
        let mut w = self.blank_window(0, 24, VIS24);
        (w.w, w.h, w.mapped, w.cmap) = (self.screen.w, self.screen.h, true, CMAP);
        w.back = Back::Pixel(if self.rooted { 0x2b3340 } else { 0 });
        self.wins.insert(ROOT, w);
        self.make_manager();
        if let Some((w, h, title)) = self.cfg.desktop.clone() {
            self.settle(ROOT, HashMap::new());
            let info = TopInfo { title, min: (320, 200), inc: (1, 1), frame: true, ..Default::default() };
            let surface = self.wins[&ROOT].surface.clone().unwrap();
            self.host.send(HostCmd::Show { win: ROOT, at: Rect::new(0, 0, w, h), placed: false, popup: false, owner: 0, info, surface, shape: None });
        }
    }

    pub fn blank_window(&self, parent: u32, depth: u8, visual: u32) -> Window {
        Window {
            parent,
            children: vec![],
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            bw: 0,
            depth,
            visual,
            cmap: 0,
            input_only: false,
            mapped: false,
            popup: false,
            back: Back::None,
            border: Back::Pixel(0),
            bit_gravity: 0,
            win_gravity: 1,
            backing: (0, u32::MAX, 0),
            save_under: false,
            masks: vec![],
            no_propagate: 0,
            cursor: None,
            props: vec![],
            grabs: vec![],
            bounding: None,
            clipping: None,
            touch: None,
            shape_watch: vec![],
            surface: None,
            placed: false,
            ax: 0,
            ay: 0,
            seen: false,
            clip: Default::default(),
            full: Default::default(),
            edge: Default::default(),
            visibility: 3,
        }
    }

    pub fn is_top(&self, w: u32) -> bool {
        !self.rooted && self.wins.get(&w).is_some_and(|w| w.parent == ROOT)
    }
    /// The top-level window that contains a window (None for the root).
    pub fn top_of(&self, mut w: u32) -> Option<u32> {
        if self.rooted {
            return self.wins.contains_key(&w).then_some(ROOT);
        }
        loop {
            let p = self.wins.get(&w)?.parent;
            match p {
                0 => return None,
                ROOT => return Some(w),
                _ => w = p,
            }
        }
    }
    pub fn is_inside(&self, mut w: u32, outer: u32) -> bool {
        while let Some(win) = self.wins.get(&w) {
            if win.parent == outer {
                return true;
            }
            w = win.parent;
        }
        false
    }
    pub fn viewable(&self, mut w: u32) -> bool {
        while let Some(win) = self.wins.get(&w) {
            if !win.mapped {
                return false;
            }
            if win.parent == 0 {
                return true;
            }
            w = win.parent;
        }
        false
    }
    /// A window's inside origin in root coordinates.
    pub fn origin(&self, mut w: u32) -> (i32, i32) {
        let (mut x, mut y) = (0, 0);
        while let Some(win) = self.wins.get(&w).filter(|w| w.parent != 0) {
            x += win.x + win.bw;
            y += win.y + win.bw;
            w = win.parent;
        }
        (x, y)
    }

    // ------------------------------------------------------------ visibility

    fn layout(&mut self, id: u32, origin: (i32, i32), room: Region, shown: bool) {
        let w = self.wins.get_mut(&id).unwrap();
        let shown = shown && w.mapped;
        let top = w.parent == if self.rooted { 0 } else { ROOT };
        let (ax, ay) = if top { (w.bw, w.bw) } else { (origin.0 + w.x + w.bw, origin.1 + w.y + w.bw) };
        (w.ax, w.ay, w.seen) = (ax, ay, shown);
        let outer = Rect::new(ax - w.bw, ay - w.bw, w.w + 2 * w.bw, w.h + 2 * w.bw);
        let inner = Rect::new(ax, ay, w.w, w.h);
        let mut all = if shown { room.and_rect(&outer) } else { Region::default() };
        if let Some(b) = w.bounding.as_ref().filter(|_| !all.empty()) {
            all = all.and(&b.at(ax, ay));
        }
        let mut full = all.and_rect(&inner);
        if let Some(c) = w.clipping.as_ref().filter(|_| !full.empty()) {
            full = full.and(&c.at(ax, ay));
        }
        w.edge = Rc::new(if w.bw == 0 && w.clipping.is_none() { Region::default() } else { all.minus(&full) });
        if w.input_only {
            (w.clip, w.full, w.edge) = Default::default();
            for k in w.children.clone() {
                self.layout(k, (ax, ay), full.clone(), shown);
            }
            return;
        }
        w.full = Rc::new(full.clone());
        let mut rest = full;
        for k in w.children.clone().into_iter().rev() {
            self.layout(k, (ax, ay), rest.clone(), shown);
            let c = &self.wins[&k];
            if c.mapped && !c.input_only && !rest.empty() {
                let outer = Rect::new(c.ax - c.bw, c.ay - c.bw, c.w + 2 * c.bw, c.h + 2 * c.bw);
                rest = match &c.bounding {
                    None => rest.minus_rect(&outer),
                    Some(b) => rest.minus(&b.at(c.ax, c.ay).and_rect(&outer)),
                };
            }
        }
        self.wins.get_mut(&id).unwrap().clip = Rc::new(rest);
    }

    fn remember(&self, id: u32, old: &mut HashMap<u32, Before>) {
        let w = &self.wins[&id];
        if w.seen {
            old.insert(id, Before { clip: w.clip.clone(), edge: w.edge.clone(), ax: w.ax, ay: w.ay, w: w.w, h: w.h, bw: w.bw });
            w.children.iter().for_each(|k| self.remember(*k, old));
        }
    }

    fn inner_order(&self, id: u32, out: &mut Vec<u32>) {
        if self.wins[&id].seen {
            out.push(id);
            self.wins[&id].children.iter().for_each(|k| self.inner_order(*k, out));
        }
    }

    /// Makes a change inside a top-level window and repairs the picture: content that moved is copied,
    /// what came into view is painted with its background and reported as exposed.
    pub fn change<R>(&mut self, win: u32, f: impl FnOnce(&mut Self) -> R) -> R {
        let Some(top) = self.top_of(win) else { return f(self) };
        let mut old = HashMap::new();
        self.remember(top, &mut old);
        let r = f(self);
        if self.wins.contains_key(&top) {
            self.settle(top, old);
        }
        r
    }

    fn settle(&mut self, top: u32, old: HashMap<u32, Before>) {
        let t = &self.wins[&top];
        // Absurdly large windows keep pixels for their first part only.
        let w = (t.w + 2 * t.bw).min(MAX_SIDE);
        let size = Rect::new(0, 0, w, (t.h + 2 * t.bw).min(MAX_AREA / w).min(MAX_SIDE));
        let (shown, depth) = (t.mapped && !t.input_only, t.depth);
        self.layout(top, (0, 0), Region::rect(size), true);
        if !shown {
            self.wins.get_mut(&top).unwrap().surface = None;
            self.dirty.remove(&top);
            return;
        }
        let mut before: Option<Surface> = None;
        let surf = match &self.wins[&top].surface {
            Some(s) => {
                let mut g = s.lock().unwrap();
                if (g.w, g.h) != (size.w, size.h) {
                    let mut new = Surface::new(size.w, size.h, depth);
                    new.px = g.read(&size);
                    before = Some(std::mem::replace(&mut *g, new));
                }
                drop(g);
                s.clone()
            }
            None => {
                let s = Surface::shared(size.w, size.h, depth);
                self.wins.get_mut(&top).unwrap().surface = Some(s.clone());
                s
            }
        };
        let mut order = vec![];
        self.inner_order(top, &mut order);
        let mut moves = vec![];
        let mut paint = vec![];
        for id in &order {
            let w = &self.wins[id];
            let Some(o) = old.get(id) else {
                paint.push((*id, (*w.clip).clone(), (*w.edge).clone()));
                continue;
            };
            let resized = (o.w, o.h) != (w.w, w.h);
            let same_place = (o.ax, o.ay) == (w.ax, w.ay);
            if !resized && same_place && Rc::ptr_eq(&o.clip, &w.clip) {
                continue;
            }
            let pulled = if resized { pull(w.bit_gravity, w.w - o.w, w.h - o.h) } else { (0, 0) };
            let (dx, dy) = (w.ax - o.ax + pulled.0, w.ay - o.ay + pulled.1);
            let kept = if resized && w.bit_gravity == 0 { Region::default() } else { o.clip.at(dx, dy).and(&w.clip) };
            let edge = if !resized && same_place && o.bw == w.bw { w.edge.minus(&o.edge) } else { (*w.edge).clone() };
            let fresh = w.clip.minus(&kept);
            if (dx, dy) != (0, 0) && !kept.empty() {
                moves.push((kept, dx, dy));
            }
            paint.push((*id, fresh, edge));
        }
        if !moves.is_empty() {
            let mut g = surf.lock().unwrap();
            let before = before.unwrap_or_else(|| Surface { px: g.px.clone(), ..*g });
            for (kept, dx, dy) in &moves {
                let b = kept.bounds();
                let px = before.read(&b.at(-dx, -dy));
                surface::put(&mut g, kept, &b, &px, Op::COPY);
            }
            drop(g);
            moves.iter().for_each(|m| self.damage(top, m.0.bounds()));
        }
        for (id, fresh, edge) in &paint {
            self.paint_back(*id, fresh, false);
            self.paint_back(*id, edge, true);
        }
        for (id, fresh, _) in paint {
            self.expose(id, &fresh);
        }
        for id in order {
            let w = self.wins.get_mut(&id).unwrap();
            let area: i64 = w.full.rects.iter().map(|r| r.w as i64 * r.h as i64).sum();
            let state = if area == 0 { 2 } else { (area != w.w as i64 * w.h as i64) as u8 };
            if state != w.visibility && !w.input_only {
                w.visibility = state;
                self.deliver(id, VISIBILITY, &Ev::new(15, 0).u32(id).u8(state));
            }
        }
    }

    pub fn damage(&mut self, top: u32, r: Rect) {
        if !r.empty() {
            let d = self.dirty.entry(top).or_default();
            *d = d.join(&r);
            self.damaged(top, r);
        }
    }

    /// The background that really shows, and the origin of its tile (ParentRelative looks further out).
    fn backdrop(&self, id: u32) -> (Back, i32, i32) {
        let mut w = &self.wins[&id];
        while matches!(w.back, Back::Parent) {
            match self.wins.get(&w.parent) {
                Some(p) if w.parent != ROOT || self.rooted => w = p,
                _ => return (Back::None, 0, 0),
            }
        }
        (w.back.clone(), w.ax, w.ay)
    }

    /// Paints a part (in surface coordinates) with the window's background or border.
    pub fn paint_back(&mut self, id: u32, part: &Region, border: bool) {
        if part.empty() {
            return;
        }
        let (back, ox, oy) = if border { (self.wins[&id].border.clone(), self.wins[&id].ax, self.wins[&id].ay) } else { self.backdrop(id) };
        let Some((top, surf)) = self.top_of(id).and_then(|t| Some((t, self.wins[&t].surface.clone()?))) else { return };
        let b = part.bounds();
        match back {
            Back::Pixel(p) => surface::fill_rect(&mut surf.lock().unwrap(), part, &b, &Src::Solid(p), Op::COPY),
            Back::Pixmap(t) => {
                let t = t.lock().unwrap();
                surface::fill_rect(&mut surf.lock().unwrap(), part, &b, &Src::Tile { s: &t, ox, oy }, Op::COPY)
            }
            _ => return,
        }
        self.damage(top, b);
    }

    /// Reports parts (surface coordinates) that a program has to draw.
    pub fn expose(&mut self, id: u32, part: &Region) {
        if part.empty() || self.selecting(id, EXPOSURE).is_empty() {
            return;
        }
        let (ax, ay) = (self.wins[&id].ax, self.wins[&id].ay);
        // Many small pieces cost a program more than one larger one.
        let rects = if part.rects.len() > 12 { vec![part.bounds()] } else { part.rects.clone() };
        for (i, r) in rects.iter().enumerate() {
            let e = Ev::new(12, 0).u32(id).d16(r.x - ax).d16(r.y - ay).d16(r.w).d16(r.h).d16((rects.len() - 1 - i) as i32);
            self.deliver(id, EXPOSURE, &e);
        }
    }

    // ------------------------------------------------------------ requests

    pub fn create_window(&mut self, c: u32, depth: u8, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        self.fresh(c, id)?;
        let parent = self.win_arg(r)?;
        let (x, y, w, h, bw, class, visual) = (r.i16()?, r.i16()?, r.d16()?, r.d16()?, r.d16()?, r.u16()?, r.u32()?);
        if w == 0 || h == 0 {
            return Err(XErr(BAD_VALUE, 0));
        }
        let p = &self.wins[&parent];
        let input_only = match class {
            0 => p.input_only,
            1 => false,
            2 => true,
            v => return Err(XErr(BAD_VALUE, v as u32)),
        };
        if p.input_only && !input_only {
            return Err(XErr(BAD_MATCH, 0));
        }
        let depth = if depth == 0 && !input_only { p.depth } else { depth };
        let visual = if visual == 0 { p.visual } else { visual };
        let fits = matches!((depth, visual), (24, VIS24) | (32, VIS32)) || (input_only && depth == 0);
        if !fits || (input_only && bw != 0) {
            return Err(XErr(BAD_MATCH, 0));
        }
        let mut win = self.blank_window(parent, depth, visual);
        (win.x, win.y, win.w, win.h, win.bw, win.input_only) = (x, y, w, h, bw, input_only);
        win.cmap = if visual == p.visual { p.cmap } else { 0 };
        win.border = if depth == p.depth { p.border.clone() } else { Back::Pixel(0) };
        self.wins.insert(id, win);
        self.wins.get_mut(&parent).unwrap().children.push(id);
        if let Err(e) = self.set_attributes(c, id, r) {
            self.wins.get_mut(&parent).unwrap().children.pop();
            self.wins.remove(&id);
            return Err(e);
        }
        let popup = self.wins[&id].popup;
        self.deliver(parent, SUBSTRUCTURE, &Ev::new(16, 0).u32(parent).u32(id).i16(x).i16(y).d16(w).d16(h).d16(bw).u8(popup as u8));
        if self.top_of(id).is_some_and(|t| t != id) {
            // Not mapped yet: it only needs its place.
            let (ax, ay) = (self.wins[&parent].ax, self.wins[&parent].ay);
            self.layout(id, (ax, ay), Region::default(), false);
        }
        Ok(())
    }

    fn pixmap_arg(&self, id: u32, depth: u8) -> XResult<crate::surface::SurfRef> {
        let p = self.pixmaps.get(&id).ok_or(XErr(BAD_PIXMAP, id))?;
        if p.s.lock().unwrap().depth != depth {
            return Err(XErr(BAD_MATCH, id));
        }
        Ok(p.s.clone())
    }

    fn set_attributes(&mut self, c: u32, id: u32, r: &mut Rd) -> XResult {
        let mask = r.u32()?;
        if mask >> 15 != 0 {
            return Err(XErr(BAD_VALUE, mask));
        }
        let (depth, parent) = (self.wins[&id].depth, self.wins[&id].parent);
        // Of the two ways to give a background or border the pixel value counts: it comes second.
        for bit in (0..15).filter(|b| mask >> b & 1 == 1) {
            let v = r.u32()?;
            let small = |max: u32| if v > max { Err(XErr(BAD_VALUE, v)) } else { Ok(v as u8) };
            let new_back = match (bit, v) {
                (0, 0) => Some(Back::None),
                (0, 1) => Some(Back::Parent),
                (0, p) => Some(Back::Pixmap(self.pixmap_arg(p, depth)?)),
                (2, 0) => Some(self.wins.get(&parent).map(|p| p.border.clone()).unwrap_or(Back::Pixel(0))),
                (2, p) => Some(Back::Pixmap(self.pixmap_arg(p, depth)?)),
                (1 | 3, p) => Some(Back::Pixel(p)),
                _ => None,
            };
            let cursor = if bit == 14 && v != 0 { Some(self.cursors.get(&v).ok_or(XErr(BAD_CURSOR, v))?.clone()) } else { None };
            if bit == 13 && v != 0 && !self.cmaps.contains_key(&v) {
                return Err(XErr(BAD_COLORMAP, v));
            }
            let parent_cmap = self.wins.get(&parent).map(|p| p.cmap).unwrap_or(CMAP);
            if bit == 11 {
                // Only one program at a time may redirect, or get button presses.
                for one in [SUBSTRUCTURE_REDIRECT, RESIZE_REDIRECT, BUTTON_PRESS] {
                    if v & one != 0 && self.wins[&id].masks.iter().any(|m| m.0 != c && m.1 & one != 0) {
                        return Err(XErr(BAD_ACCESS, 0));
                    }
                }
            }
            let w = self.wins.get_mut(&id).unwrap();
            match bit {
                0 | 1 => w.back = new_back.unwrap(),
                2 | 3 => {
                    w.border = new_back.unwrap();
                    let edge = w.edge.clone();
                    self.paint_back(id, &edge, true);
                }
                4 => w.bit_gravity = small(10)?,
                5 => w.win_gravity = small(10)?,
                6 => w.backing.0 = small(2)?,
                7 => w.backing.1 = v,
                8 => w.backing.2 = v,
                9 => w.popup = v & 0xff != 0,
                10 => w.save_under = v & 0xff != 0,
                11 => {
                    w.masks.retain(|m| m.0 != c);
                    if v != 0 {
                        w.masks.push((c, v));
                    }
                }
                12 => w.no_propagate = v,
                13 => {
                    w.cmap = if v == 0 { parent_cmap } else { v };
                    let e = Ev::new(32, 0).u32(id).u32(w.cmap).u8(1).u8(1);
                    self.deliver(id, COLORMAP_CHANGE, &e);
                }
                _ => w.cursor = cursor,
            }
        }
        self.update_cursor();
        Ok(())
    }

    pub fn change_attributes(&mut self, c: u32, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        self.set_attributes(c, w, r)
    }

    pub fn get_attributes(&mut self, c: u32, r: &mut Rd) -> XResult {
        let id = self.win_arg(r)?;
        let w = &self.wins[&id];
        let mine = w.masks.iter().find(|m| m.0 == c).map_or(0, |m| m.1);
        let all = w.masks.iter().fold(0, |a, m| a | m.1);
        let map = if !w.mapped { 0 } else if self.viewable(id) { 2 } else { 1 };
        let mut b = Reply::new(self.clients[&c].msb, w.backing.0);
        b.u32(w.visual).u16(if w.input_only { 2 } else { 1 }).u8(w.bit_gravity).u8(w.win_gravity).u32(w.backing.1).u32(w.backing.2);
        b.u8(w.save_under as u8).u8(1).u8(map).u8(w.popup as u8).u32(w.cmap).u32(all).u32(mine).u16(w.no_propagate as u16).u16(0);
        self.reply(c, 0, |r| *r = b);
        Ok(())
    }

    pub fn destroy(&mut self, id: u32) {
        if !self.wins.contains_key(&id) || id == ROOT {
            return;
        }
        self.unmap(id, false);
        self.remove_tree(id);
    }

    fn remove_tree(&mut self, id: u32) {
        for k in self.wins[&id].children.clone() {
            self.remove_tree(k);
        }
        self.notify(id, |on| Ev::new(17, 0).u32(on).u32(id));
        self.input_window_gone(id);
        let Some(w) = self.wins.remove(&id) else { return };
        if let Some(p) = self.wins.get_mut(&w.parent) {
            p.children.retain(|k| *k != id);
        }
        self.ext.window_gone(id);
        self.selections_gone(1, |s| s.0 == id);
        self.states.remove(&id);
        self.infos.remove(&id);
        self.dirty.remove(&id);
    }

    pub fn change_save_set(&mut self, c: u32, mode: u8, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        if Self::owner_of(w) == c {
            return Err(XErr(BAD_MATCH, w));
        }
        let saved = &mut self.clients.get_mut(&c).unwrap().saved;
        saved.retain(|s| *s != w);
        match mode {
            0 => saved.push(w),
            1 => {}
            v => return Err(XErr(BAD_VALUE, v as u32)),
        }
        Ok(())
    }

    /// Takes a window out of the windows of a client that is leaving.
    pub fn rescue(&mut self, w: u32, client: u32) {
        let mut outer = match self.wins.get(&w) {
            Some(x) => x.parent,
            None => return,
        };
        let mut inside = false;
        while outer != 0 && outer != ROOT {
            inside |= Self::owner_of(outer) == client;
            if inside && Self::owner_of(outer) != client {
                break;
            }
            outer = self.wins[&outer].parent;
        }
        if inside {
            let (x, y) = self.origin(w);
            let (px, py) = self.origin(outer);
            let bw = self.wins[&w].bw;
            self.move_to(w, outer, x - px - bw, y - py - bw);
        }
        self.map(w);
    }

    fn move_to(&mut self, id: u32, parent: u32, x: i32, y: i32) {
        let was = self.wins[&id].mapped;
        self.unmap(id, false);
        let old = self.wins[&id].parent;
        let popup = self.wins[&id].popup;
        let make = |on: u32| Ev::new(21, 0).u32(on).u32(id).u32(parent).i16(x).i16(y).u8(popup as u8);
        self.deliver(id, STRUCTURE, &make(id));
        self.deliver(old, SUBSTRUCTURE, &make(old));
        self.deliver(parent, SUBSTRUCTURE, &make(parent));
        self.wins.get_mut(&old).unwrap().children.retain(|k| *k != id);
        self.wins.get_mut(&parent).unwrap().children.push(id);
        let w = self.wins.get_mut(&id).unwrap();
        (w.parent, w.x, w.y) = (parent, x, y);
        if was {
            self.map(id);
        }
    }

    pub fn reparent(&mut self, _c: u32, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        let parent = self.win_arg(r)?;
        let (x, y) = (r.i16()?, r.i16()?);
        if w == ROOT || w == parent || self.is_inside(parent, w) || (self.wins[&parent].input_only && !self.wins[&w].input_only) {
            return Err(XErr(BAD_MATCH, 0));
        }
        self.move_to(w, parent, x, y);
        Ok(())
    }

    fn redirector(&self, parent: u32, c: u32) -> Option<u32> {
        self.selecting(parent, SUBSTRUCTURE_REDIRECT).into_iter().find(|r| *r != c)
    }

    pub fn map_request(&mut self, c: u32, id: u32) -> XResult {
        let w = &self.wins[&id];
        if w.mapped || w.parent == 0 {
            return Ok(());
        }
        let parent = w.parent;
        if let Some(to) = self.redirector(parent, c).filter(|_| !w.popup) {
            self.send(to, &Ev::new(20, 0).u32(parent).u32(id));
            return Ok(());
        }
        self.map(id);
        Ok(())
    }

    pub fn map(&mut self, id: u32) {
        if self.wins.get(&id).is_none_or(|w| w.mapped || w.parent == 0) {
            return;
        }
        let top = self.is_top(id);
        let popup = self.wins[&id].popup;
        if top {
            self.before_show(id);
        }
        self.change(id, |s| {
            s.wins.get_mut(&id).unwrap().mapped = true;
            s.notify(id, |on| Ev::new(19, 0).u32(on).u32(id).u8(popup as u8));
        });
        if top {
            self.show_top(id);
        }
        self.repick();
    }

    pub fn unmap(&mut self, id: u32, by_resize: bool) {
        if self.wins.get(&id).is_none_or(|w| !w.mapped || w.parent == 0) {
            return;
        }
        let top = self.is_top(id);
        self.change(id, |s| {
            s.wins.get_mut(&id).unwrap().mapped = false;
            s.notify(id, |on| Ev::new(18, 0).u32(on).u32(id).u8(by_resize as u8));
        });
        if top {
            self.host.send(HostCmd::Hide(id));
            self.after_hide(id);
        }
        self.input_window_hidden();
        self.repick();
    }

    pub fn configure_request(&mut self, c: u32, r: &mut Rd) -> XResult {
        let id = self.win_arg(r)?;
        let mask = r.u16()?;
        r.skip(2)?;
        let w = &self.wins[&id];
        if w.parent == 0 {
            return Ok(());
        }
        let (parent, popup) = (w.parent, w.popup);
        let mut n = Change { x: w.x, y: w.y, w: w.w, h: w.h, bw: w.bw, stack: None, by_host: false };
        let (mut sibling, mut mode) = (0, None);
        for bit in (0..7).filter(|b| mask >> b & 1 == 1) {
            let v = r.u32()?;
            match bit {
                0 => n.x = v as i16 as i32,
                1 => n.y = v as i16 as i32,
                2 | 3 => {
                    let v = (v & 0xffff) as i32;
                    if v == 0 {
                        return Err(XErr(BAD_VALUE, 0));
                    }
                    *(if bit == 2 { &mut n.w } else { &mut n.h }) = v;
                }
                4 => n.bw = (v & 0xffff) as i32,
                5 => {
                    if self.wins.get(&v).is_none_or(|s| s.parent != parent) || v == id {
                        return Err(XErr(if self.wins.contains_key(&v) { BAD_MATCH } else { BAD_WINDOW }, v));
                    }
                    sibling = v;
                }
                _ => mode = Some(v as u8),
            }
        }
        if mask & 32 != 0 && mode.is_none() || (w.input_only && n.bw != 0) {
            return Err(XErr(BAD_MATCH, 0));
        }
        if let Some(m) = mode.filter(|m| *m > 4) {
            return Err(XErr(BAD_VALUE, m as u32));
        }
        if let Some(to) = self.redirector(parent, c).filter(|_| !popup) {
            let e = Ev::new(23, mode.unwrap_or(0)).u32(parent).u32(id).u32(sibling).i16(n.x).i16(n.y).d16(n.w).d16(n.h).d16(n.bw).d16(mask as i32);
            self.send(to, &e);
            return Ok(());
        }
        if (n.w, n.h) != (w.w, w.h) {
            if let Some(to) = self.selecting(id, RESIZE_REDIRECT).into_iter().find(|o| *o != c) {
                self.send(to, &Ev::new(25, 0).u32(id).d16(n.w).d16(n.h));
                (n.w, n.h) = (self.wins[&id].w, self.wins[&id].h);
            }
        }
        n.stack = mode.map(|m| (sibling, m));
        if mask & 3 != 0 {
            self.wins.get_mut(&id).unwrap().placed = true;
        }
        self.configure(id, n);
        Ok(())
    }

    fn overlap(&self, a: u32, b: u32) -> bool {
        let r = |w: &Window| Rect::new(w.x, w.y, w.w + 2 * w.bw, w.h + 2 * w.bw);
        let (a, b) = (&self.wins[&a], &self.wins[&b]);
        a.mapped && b.mapped && !r(a).and(&r(b)).empty()
    }

    /// Where a window goes among its siblings: its new position in the list (counted without itself).
    fn restack(&self, id: u32, sibling: u32, mode: u8) -> Option<usize> {
        let all = &self.wins[&self.wins[&id].parent].children;
        let at = all.iter().position(|k| *k == id)?;
        let rest: Vec<u32> = all.iter().copied().filter(|k| *k != id).collect();
        let sib = rest.iter().position(|k| *k == sibling);
        let others = |above: bool| all.iter().enumerate().any(|(i, k)| *k != id && (i > at) == above && (sibling == 0 || *k == sibling) && self.overlap(id, *k));
        let (raise, lower) = (rest.len(), 0);
        let new = match mode {
            0 => sib.map_or(raise, |s| s + 1),
            1 => sib.unwrap_or(lower),
            2 if others(true) => raise,
            3 if others(false) => lower,
            4 if others(true) => raise,
            4 if others(false) => lower,
            _ => return None,
        };
        (new != at).then_some(new)
    }

    pub fn configure(&mut self, id: u32, n: Change) {
        let Some(w) = self.wins.get(&id) else { return };
        let old = (w.x, w.y, w.w, w.h, w.bw);
        let (parent, popup, top) = (w.parent, w.popup, w.parent == ROOT);
        let place = n.stack.and_then(|(s, m)| self.restack(id, s, m));
        if place.is_none() && old == (n.x, n.y, n.w, n.h, n.bw) {
            return;
        }
        let (dw, dh) = (n.w - w.w, n.h - w.h);
        self.change(id, |s| {
            let w = s.wins.get_mut(&id).unwrap();
            (w.x, w.y, w.w, w.h, w.bw) = (n.x, n.y, n.w, n.h, n.bw);
            if let Some(p) = place {
                let all = &mut s.wins.get_mut(&parent).unwrap().children;
                all.retain(|k| *k != id);
                all.insert(p, id);
            }
            let none = vec![];
            let all = s.wins.get(&parent).map_or(&none, |p| &p.children);
            let below = all.iter().position(|k| *k == id).filter(|i| *i > 0).map_or(0, |i| all[i - 1]);
            s.notify(id, |on| Ev::new(22, 0).u32(on).u32(id).u32(below).i16(n.x).i16(n.y).d16(n.w).d16(n.h).d16(n.bw).u8(popup as u8));
            if (dw, dh) != (0, 0) {
                for k in s.wins[&id].children.clone() {
                    let g = s.wins[&k].win_gravity;
                    if g == 0 {
                        s.unmap(k, true);
                        continue;
                    }
                    let (dx, dy) = if g == 10 { (old.0 - n.x, old.1 - n.y) } else { pull(g, dw, dh) };
                    if (dx, dy) != (0, 0) {
                        let w = s.wins.get_mut(&k).unwrap();
                        w.x += dx;
                        w.y += dy;
                        let (x, y) = (w.x, w.y);
                        s.notify(k, |on| Ev::new(24, 0).u32(on).u32(k).i16(x).i16(y));
                    }
                }
            }
        });
        if (dw, dh) != (0, 0) && !self.ext.buffers.is_empty() {
            self.resize_buffers(id);
        }
        if top && self.wins[&id].mapped && !n.by_host {
            if old != (n.x, n.y, n.w, n.h, n.bw) {
                self.host.send(HostCmd::Configure { win: id, at: Rect::new(n.x, n.y, n.w + 2 * n.bw, n.h + 2 * n.bw) });
            }
            if let Some(p) = place {
                self.host.send(if p == 0 && self.wins[&ROOT].children.len() > 1 { HostCmd::Lower(id) } else { HostCmd::Raise(id) });
            }
        }
        self.repick();
    }

    pub fn circulate(&mut self, c: u32, dir: u8, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        let kids = self.wins[&w].children.clone();
        // Raise the lowest window that is covered, or lower the highest one that covers another.
        let hit = if dir == 0 {
            kids.iter().enumerate().find(|(i, k)| kids[i + 1..].iter().any(|o| self.overlap(**k, *o))).map(|k| *k.1)
        } else {
            kids.iter().enumerate().rev().find(|(i, k)| kids[..*i].iter().any(|o| self.overlap(**k, *o))).map(|k| *k.1)
        };
        let Some(k) = hit else { return Ok(()) };
        if let Some(to) = self.redirector(w, c) {
            self.send(to, &Ev::new(27, 0).u32(w).u32(k).u32(0).u8(dir));
            return Ok(());
        }
        let x = &self.wins[&k];
        let n = Change { x: x.x, y: x.y, w: x.w, h: x.h, bw: x.bw, stack: Some((0, dir)), by_host: false };
        self.configure(k, n);
        self.notify(k, |on| Ev::new(26, 0).u32(on).u32(k).u32(0).u8(dir));
        Ok(())
    }

    pub fn get_geometry(&mut self, c: u32, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        let (depth, g) = if let Some(w) = self.wins.get(&id) {
            (w.depth, [w.x, w.y, w.w, w.h, w.bw])
        } else if let Some(p) = self.pixmaps.get(&id) {
            let s = p.s.lock().unwrap();
            (s.depth, [0, 0, s.w, s.h, 0])
        } else {
            return Err(XErr(BAD_DRAWABLE, id));
        };
        self.reply(c, depth, |r| {
            r.u32(ROOT).i16(g[0]).i16(g[1]).d16(g[2]).d16(g[3]).d16(g[4]);
        });
        Ok(())
    }

    pub fn query_tree(&mut self, c: u32, r: &mut Rd) -> XResult {
        let id = self.win_arg(r)?;
        let (parent, kids) = (self.wins[&id].parent, self.wins[&id].children.clone());
        self.reply(c, 0, |r| {
            r.u32(ROOT).u32(parent).u16(kids.len() as u16).zero(14);
            kids.iter().for_each(|k| {
                r.u32(*k);
            });
        });
        Ok(())
    }

    pub fn translate(&mut self, c: u32, r: &mut Rd) -> XResult {
        let (src, dst) = (self.win_arg(r)?, self.win_arg(r)?);
        let (x, y) = (r.i16()?, r.i16()?);
        let (a, b) = (self.origin(src), self.origin(dst));
        let (x, y) = (x + a.0 - b.0, y + a.1 - b.1);
        let child = self.child_at(dst, x, y).unwrap_or(0);
        self.reply(c, 1, |r| {
            r.u32(child).i16(x).i16(y);
        });
        Ok(())
    }

    /// The mapped child under a point of a window.
    pub fn child_at(&self, win: u32, x: i32, y: i32) -> Option<u32> {
        self.wins[&win].children.iter().rev().copied().find(|k| {
            let w = &self.wins[k];
            let outer = Rect::new(w.x, w.y, w.w + 2 * w.bw, w.h + 2 * w.bw);
            w.mapped && outer.has(x, y) && [&w.bounding, &w.touch].iter().all(|s| s.as_ref().is_none_or(|b| b.has(x - w.x - w.bw, y - w.y - w.bw)))
        })
    }
}
