//! Atoms, properties, selections, fonts, colours, cursors, keyboard settings and small extensions.
use crate::event::*;
use crate::ext::EXTENSIONS;
use crate::font::{Font, Metrics, Prop};
use crate::host::CursorDef;
use crate::server::*;
use crate::wire::*;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

const ATOMS: &str = "PRIMARY SECONDARY ARC ATOM BITMAP CARDINAL COLORMAP CURSOR CUT_BUFFER0 CUT_BUFFER1 CUT_BUFFER2 CUT_BUFFER3 CUT_BUFFER4 CUT_BUFFER5 CUT_BUFFER6 CUT_BUFFER7 DRAWABLE FONT INTEGER PIXMAP POINT RECTANGLE RESOURCE_MANAGER RGB_COLOR_MAP RGB_BEST_MAP RGB_BLUE_MAP RGB_DEFAULT_MAP RGB_GRAY_MAP RGB_GREEN_MAP RGB_RED_MAP STRING VISUALID WINDOW WM_COMMAND WM_HINTS WM_CLIENT_MACHINE WM_ICON_NAME WM_ICON_SIZE WM_NAME WM_NORMAL_HINTS WM_SIZE_HINTS WM_ZOOM_HINTS MIN_SPACE NORM_SPACE MAX_SPACE END_SPACE SUPERSCRIPT_X SUPERSCRIPT_Y SUBSCRIPT_X SUBSCRIPT_Y UNDERLINE_POSITION UNDERLINE_THICKNESS STRIKEOUT_ASCENT STRIKEOUT_DESCENT ITALIC_ANGLE X_HEIGHT QUAD_WIDTH WEIGHT POINT_SIZE RESOLUTION COPYRIGHT NOTICE FONT_NAME FAMILY_NAME FULL_NAME CAP_HEIGHT WM_CLASS WM_TRANSIENT_FOR";

pub fn first_atoms() -> (Vec<String>, HashMap<String, u32>) {
    let v: Vec<String> = ATOMS.split(' ').map(String::from).collect();
    let m = v.iter().enumerate().map(|(i, s)| (s.clone(), i as u32 + 1)).collect();
    (v, m)
}

pub fn color_names() -> HashMap<String, (u8, u8, u8)> {
    let mut m = HashMap::new();
    for l in include_str!("../assets/rgb.txt").lines().filter(|l| !l.starts_with('!')) {
        let mut p = l.split_whitespace();
        let mut n = || p.next().and_then(|v| v.parse::<u8>().ok());
        if let (Some(r), Some(g), Some(b)) = (n(), n(), n()) {
            m.insert(p.collect::<Vec<_>>().join(" ").to_lowercase(), (r, g, b));
        }
    }
    m
}

fn latin(b: &[u8]) -> String {
    b.iter().map(|c| *c as char).collect()
}
fn bytes(s: &str) -> Vec<u8> {
    s.chars().map(|c| if (c as u32) < 256 { c as u8 } else { b'?' }).collect()
}

impl Server {
    // ------------------------------------------------------------ atoms and properties

    pub fn atom(&mut self, name: &str) -> u32 {
        if let Some(a) = self.atom_ids.get(name) {
            return *a;
        }
        self.atoms.push(name.to_string());
        let a = self.atoms.len() as u32;
        self.atom_ids.insert(name.to_string(), a);
        a
    }
    fn atom_arg(&self, r: &mut Rd) -> XResult<u32> {
        let a = r.u32()?;
        if a == 0 || a as usize > self.atoms.len() {
            return Err(XErr(BAD_ATOM, a));
        }
        Ok(a)
    }

    pub fn intern_atom(&mut self, c: u32, only: u8, r: &mut Rd) -> XResult {
        let n = r.u16()? as usize;
        r.skip(2)?;
        let name = latin(r.bytes(n)?);
        let a = if only != 0 { self.atom_ids.get(&name).copied().unwrap_or(0) } else { self.atom(&name) };
        self.reply(c, 0, |r| {
            r.u32(a);
        });
        Ok(())
    }
    pub fn atom_name(&mut self, c: u32, r: &mut Rd) -> XResult {
        let a = self.atom_arg(r)?;
        let name = bytes(&self.atoms[a as usize - 1]);
        self.reply(c, 0, |r| {
            r.u16(name.len() as u16).zero(22).bytes(&name);
        });
        Ok(())
    }

    pub fn property_event(&mut self, w: u32, name: u32, gone: bool) {
        let e = Ev::new(28, 0).u32(w).u32(name).u32(self.now()).u8(gone as u8);
        self.deliver(w, PROPERTY_CHANGE, &e);
        self.property_changed(w, name);
    }
    /// Sets a property; its data is kept in little-endian order.
    pub fn set_property(&mut self, w: u32, p: Property) {
        let Some(win) = self.wins.get_mut(&w) else { return };
        let name = p.name;
        match win.props.iter_mut().find(|o| o.name == name) {
            Some(o) => *o = p,
            None => win.props.push(p),
        }
        self.property_event(w, name, false);
    }

    pub fn change_property(&mut self, c: u32, mode: u8, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        let (name, typ) = (self.atom_arg(r)?, self.atom_arg(r)?);
        let format = r.u8()?;
        r.skip(3)?;
        let n = r.u32()? as usize;
        if ![8, 16, 32].contains(&format) || mode > 2 {
            return Err(XErr(BAD_VALUE, format as u32));
        }
        let mut data = r.bytes(n.saturating_mul(format as usize / 8))?.to_vec();
        if self.clients[&c].msb {
            swap_units(&mut data, format);
        }
        if mode != 0 {
            if let Some(o) = self.wins[&w].props.iter().find(|p| p.name == name) {
                if (o.typ, o.format) != (typ, format) {
                    return Err(XErr(BAD_MATCH, 0));
                }
                data = if mode == 1 { [&data[..], &o.data[..]].concat() } else { [&o.data[..], &data[..]].concat() };
            }
        }
        self.set_property(w, Property { name, typ, format, data });
        Ok(())
    }
    pub fn delete_property(&mut self, r: &mut Rd) -> XResult {
        let (w, name) = (self.win_arg(r)?, self.atom_arg(r)?);
        let props = &mut self.wins.get_mut(&w).unwrap().props;
        let n = props.len();
        props.retain(|p| p.name != name);
        if props.len() < n {
            self.property_event(w, name, true);
        }
        Ok(())
    }
    pub fn get_property(&mut self, c: u32, delete: u8, r: &mut Rd) -> XResult {
        let (w, name) = (self.win_arg(r)?, self.atom_arg(r)?);
        let (typ, at, len) = (r.u32()?, r.u32()? as usize * 4, r.u32()? as usize * 4);
        let msb = self.clients[&c].msb;
        let Some(p) = self.wins[&w].props.iter().find(|p| p.name == name) else {
            self.reply(c, 0, |r| {
                r.u32(0).u32(0).u32(0);
            });
            return Ok(());
        };
        let (ptype, format) = (p.typ, p.format);
        if typ != 0 && typ != ptype {
            let n = p.data.len() as u32;
            self.reply(c, format, |r| {
                r.u32(ptype).u32(n).u32(0);
            });
            return Ok(());
        }
        if at > p.data.len() {
            return Err(XErr(BAD_VALUE, (at / 4) as u32));
        }
        let end = at.saturating_add(len).min(p.data.len());
        let after = p.data.len() - end;
        let mut data = p.data[at..end].to_vec();
        if msb {
            swap_units(&mut data, format);
        }
        self.reply(c, format, |r| {
            r.u32(ptype).u32(after as u32).u32((data.len() / (format as usize / 8)) as u32).zero(12).bytes(&data);
        });
        if delete != 0 && after == 0 {
            self.wins.get_mut(&w).unwrap().props.retain(|p| p.name != name);
            self.property_event(w, name, true);
        }
        Ok(())
    }
    pub fn list_properties(&mut self, c: u32, r: &mut Rd) -> XResult {
        let w = self.win_arg(r)?;
        let names: Vec<u32> = self.wins[&w].props.iter().map(|p| p.name).collect();
        self.reply(c, 0, |r| {
            r.u16(names.len() as u16).zero(22);
            names.iter().for_each(|n| {
                r.u32(*n);
            });
        });
        Ok(())
    }

    // ------------------------------------------------------------ selections and messages

    pub fn set_selection(&mut self, c: u32, r: &mut Rd) -> XResult {
        let owner = r.u32()?;
        if owner != 0 && !self.wins.contains_key(&owner) {
            return Err(XErr(BAD_WINDOW, owner));
        }
        let (sel, t) = (self.atom_arg(r)?, r.u32()?);
        let now = self.now();
        let time = if t == 0 { now } else { t };
        let old = self.selections.get(&sel).copied();
        if time.wrapping_sub(now) as i32 > 0 || old.is_some_and(|o| (time.wrapping_sub(o.2) as i32) < 0) {
            return Ok(());
        }
        if let Some((w, oc, _)) = old.filter(|o| o.1 != c || owner == 0) {
            self.send(oc, &Ev::new(29, 0).u32(time).u32(w).u32(sel));
        }
        if owner == 0 {
            self.selections.remove(&sel);
        } else {
            self.selections.insert(sel, (owner, c, time));
        }
        self.selection_changed(sel, owner, 0, time);
        self.copied(sel, owner, time);
        Ok(())
    }
    pub fn get_selection(&mut self, c: u32, r: &mut Rd) -> XResult {
        let sel = self.atom_arg(r)?;
        let w = self.selections.get(&sel).map_or(0, |s| s.0);
        self.reply(c, 0, |r| {
            r.u32(w);
        });
        Ok(())
    }
    pub fn convert_selection(&mut self, c: u32, r: &mut Rd) -> XResult {
        let who = self.win_arg(r)?;
        let (sel, target) = (self.atom_arg(r)?, self.atom_arg(r)?);
        let (prop, t) = (r.u32()?, r.u32()?);
        let settings = self.atom("_XSETTINGS_S0");
        match self.selections.get(&sel).copied() {
            // Ours are the clipboard and the place of the settings' owner: that one hands out nothing.
            Some((_, 0, _)) if sel == settings => self.send(c, &Ev::new(31, 0).u32(t).u32(who).u32(sel).u32(target).u32(0)),
            Some((_, 0, _)) => self.paste(c, who, sel, target, prop, t),
            Some((w, oc, _)) => self.send(oc, &Ev::new(30, 0).u32(t).u32(w).u32(who).u32(sel).u32(target).u32(prop)),
            None => self.send(c, &Ev::new(31, 0).u32(t).u32(who).u32(sel).u32(target).u32(0)),
        }
        Ok(())
    }

    pub fn send_event(&mut self, c: u32, propagate: u8, r: &mut Rd) -> XResult {
        let dest = r.u32()?;
        let mask = r.u32()?;
        let mut b: [u8; 32] = r.bytes(32)?.try_into().unwrap();
        if self.clients[&c].msb {
            swap(&mut b);
        }
        let mut e = Ev::new(0, 0);
        e.b = b;
        e.b[0] |= 0x80;
        let w = match dest {
            0 => self.input.win,
            1 => match self.input.focus {
                0 => return Ok(()),
                f if f == 1 || self.is_inside(self.input.win, f) => self.input.win,
                f => f,
            },
            w => w,
        };
        if !self.wins.contains_key(&w) {
            return Err(XErr(BAD_WINDOW, w));
        }
        if w == ROOT && b[0] & 0x7f == 33 && b[1] == 32 {
            let n = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap());
            self.manager_message(n(4), n(8), [n(12), n(16), n(20), n(24), n(28)]);
        }
        if w == CHECK && b[0] & 0x7f == 31 {
            self.received(u32::from_le_bytes(b[20..24].try_into().unwrap()));
            return Ok(());
        }
        if mask == 0 {
            self.send(Self::owner_of(w), &e);
            return Ok(());
        }
        let stop = if dest == 1 { self.input.focus } else { 0 };
        let mut at = w;
        while !self.deliver(at, mask, &e) && propagate != 0 && at != stop && self.wins[&at].no_propagate & mask == 0 {
            match self.wins[&at].parent {
                0 => break,
                p => at = p,
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ fonts

    fn font_head(&mut self, f: &Font, r: &mut Reply, chars: u32) {
        let put = |r: &mut Reply, m: &Metrics| {
            r.i16(m.lsb).i16(m.rsb).i16(m.width).i16(m.ascent).i16(m.descent).u16(0);
        };
        put(r, &f.min);
        r.u32(0);
        put(r, &f.max);
        r.u32(0);
        let (lo, hi, r0, r1) = f.range;
        r.u16(lo as u16).u16(hi as u16).u16(f.default).u16(f.props.len() as u16).u8(0).u8(r0).u8(r1).u8(f.all_exist as u8);
        r.i16(f.ascent).i16(f.descent).u32(chars);
        for (k, v) in &f.props {
            let k = self.atom(k);
            let v = match v {
                Prop::Int(i) => *i as u32,
                Prop::Str(s) => self.atom(s),
            };
            r.u32(k).u32(v);
        }
    }

    pub fn font_request(&mut self, c: u32, op: u8, arg: u8, r: &mut Rd) -> XResult {
        let msb = self.clients[&c].msb;
        match op {
            45 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let n = r.u16()? as usize;
                r.skip(2)?;
                let name = latin(r.bytes(n)?);
                let f = self.fonts.open(&name).ok_or(XErr(BAD_NAME, 0))?;
                self.open_fonts.insert(id, f);
            }
            46 => {
                let id = r.u32()?;
                self.open_fonts.remove(&id).ok_or(XErr(BAD_FONT, id))?;
            }
            47 | 48 => {
                let id = r.u32()?;
                let f = match self.open_fonts.get(&id) {
                    Some(f) => f.clone(),
                    None => self.gcs.get(&id).and_then(|g| g.font.clone()).map(|f| f.1).ok_or(XErr(BAD_FONT, id))?,
                };
                if op == 47 {
                    let mut b = Reply::new(msb, 0);
                    self.font_head(&f, &mut b, f.table().len() as u32);
                    for m in f.table() {
                        b.i16(m.lsb).i16(m.rsb).i16(m.width).i16(m.ascent).i16(m.descent).u16(0);
                    }
                    self.reply(c, 0, |r| *r = b);
                } else {
                    let mut text: Vec<u16> = r.bytes(r.left())?.chunks_exact(2).map(|b| u16::from_be_bytes([b[0], b[1]])).collect();
                    if arg != 0 {
                        text.pop();
                    }
                    let (a, d, w, l, rr) = f.extents(&text);
                    self.reply(c, 0, |r| {
                        r.i16(f.ascent).i16(f.descent).i16(a).i16(d).u32(w as u32).u32(l as u32).u32(rr as u32);
                    });
                }
            }
            49 | 50 => {
                let (max, n) = (r.u16()? as usize, r.u16()? as usize);
                let names = self.fonts.list(&latin(r.bytes(n)?), max);
                if op == 49 {
                    self.reply(c, 0, |r| {
                        r.u16(names.len() as u16).zero(22);
                        for n in &names {
                            r.u8(n.len() as u8).bytes(&bytes(n));
                        }
                    });
                    return Ok(());
                }
                let count = names.len();
                for (i, n) in names.iter().enumerate() {
                    let Some(f) = self.fonts.open(n) else { continue };
                    let mut b = Reply::new(msb, n.len().min(255) as u8);
                    self.font_head(&f, &mut b, (count - i) as u32);
                    b.bytes(&bytes(n));
                    self.reply(c, 0, |r| *r = b);
                }
                // The end of the list: a reply without a name.
                self.reply(c, 0, |r| {
                    r.zero(52);
                });
            }
            51 => {
                let n = r.u16()?;
                r.skip(2)?;
                self.font_path.clear();
                for _ in 0..n {
                    let l = r.u8()? as usize;
                    self.font_path.push(latin(r.bytes(l)?));
                }
            }
            _ => {
                let path = self.font_path.clone();
                self.reply(c, 0, |r| {
                    r.u16(path.len() as u16).zero(22);
                    for p in &path {
                        r.u8(p.len() as u8).bytes(&bytes(p));
                    }
                });
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ colours (TrueColor only)

    pub fn color_request(&mut self, c: u32, op: u8, _arg: u8, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        if op == 78 {
            self.fresh(c, id)?;
            self.win_arg(r)?;
            let v = r.u32()?;
            if v != VIS24 && v != VIS32 {
                return Err(XErr(BAD_VALUE, v));
            }
            self.cmaps.insert(id, v);
            return Ok(());
        }
        if op == 83 {
            self.win_arg(&mut Rd::new(&id.to_le_bytes(), false))?;
            self.reply(c, 0, |r| {
                r.u16(1).zero(22).u32(CMAP);
            });
            return Ok(());
        }
        if op != 82 || id != 0 {
            self.cmaps.get(&id).ok_or(XErr(BAD_COLORMAP, id))?;
        }
        let pixel = |r: u32, g: u32, b: u32| (r >> 8) << 16 | (g >> 8) << 8 | (b >> 8);
        let named = |s: &Self, r: &mut Rd| -> XResult<(u32, u32, u32)> {
            let n = r.u16()? as usize;
            r.skip(2)?;
            let name = latin(r.bytes(n)?).to_lowercase();
            let c = s.colors.get(&name).or_else(|| s.colors.get(&name.replace(' ', ""))).ok_or(XErr(BAD_NAME, 0))?;
            Ok((c.0 as u32 * 257, c.1 as u32 * 257, c.2 as u32 * 257))
        };
        match op {
            79 => {
                if id != CMAP {
                    self.cmaps.remove(&id);
                }
            }
            80 => {
                let src = r.u32()?;
                self.fresh(c, id)?;
                let v = *self.cmaps.get(&src).ok_or(XErr(BAD_COLORMAP, src))?;
                self.cmaps.insert(id, v);
            }
            84 => {
                let (a, b, d) = (r.u16()? as u32, r.u16()? as u32, r.u16()? as u32);
                let full = |v: u32| (v >> 8) as u16 * 257;
                self.reply(c, 0, |r| {
                    r.u16(full(a)).u16(full(b)).u16(full(d)).u16(0).u32(pixel(a, b, d));
                });
            }
            85 | 92 => {
                let (a, b, d) = named(self, r)?;
                self.reply(c, 0, |r| {
                    if op == 85 {
                        r.u32(pixel(a, b, d));
                    }
                    for _ in 0..2 {
                        r.u16(a as u16).u16(b as u16).u16(d as u16);
                    }
                });
            }
            // There are no changeable cells in a TrueColor map.
            86 | 87 => return Err(XErr(BAD_ALLOC, 0)),
            89 | 90 => return Err(XErr(BAD_ACCESS, 0)),
            91 => {
                let mut v = vec![];
                while r.left() >= 4 {
                    v.push(r.u32()?);
                }
                self.reply(c, 0, |r| {
                    r.u16(v.len() as u16).zero(22);
                    for p in &v {
                        let f = |s: u32| (p >> s & 255) as u16 * 257;
                        r.u16(f(16)).u16(f(8)).u16(f(0)).u16(0);
                    }
                });
            }
            _ => {}
        }
        Ok(())
    }

    // ------------------------------------------------------------ cursors

    fn make_cursor(standard: Option<u16>, size: (i32, i32), hot: (i32, i32), plan: Vec<u8>, fg: [u16; 3], bg: [u16; 3]) -> Rc<Cursor> {
        let color = |c: &[u16; 3]| 0xff00_0000 | ((c[0] >> 8) as u32) << 16 | ((c[1] >> 8) as u32) << 8 | (c[2] >> 8) as u32;
        let argb = plan.iter().map(|p| [0, color(&bg), color(&fg)][*p as usize]).collect();
        Rc::new(Cursor { def: Arc::new(CursorDef { standard, w: size.0, h: size.1, hot, argb }), plan })
    }

    pub fn cursor_request(&mut self, c: u32, op: u8, arg: u8, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        let colors = |r: &mut Rd| -> XResult<([u16; 3], [u16; 3])> { Ok(([r.u16()?, r.u16()?, r.u16()?], [r.u16()?, r.u16()?, r.u16()?])) };
        match op {
            93 => {
                self.fresh(c, id)?;
                let (src, mask) = (r.u32()?, r.u32()?);
                let (fg, bg) = colors(r)?;
                let hot = (r.d16()?, r.d16()?);
                let s = self.pixmaps.get(&src).ok_or(XErr(BAD_PIXMAP, src))?.s.clone();
                let (w, h, bits) = {
                    let s = s.lock().unwrap();
                    (s.w, s.h, s.px.clone())
                };
                let seen = if mask == 0 {
                    vec![1; bits.len()]
                } else {
                    let m = self.pixmaps.get(&mask).ok_or(XErr(BAD_PIXMAP, mask))?.s.lock().unwrap();
                    if (m.w, m.h, m.depth) != (w, h, 1) {
                        return Err(XErr(BAD_MATCH, mask));
                    }
                    m.px.clone()
                };
                if hot.0 >= w || hot.1 >= h {
                    return Err(XErr(BAD_MATCH, 0));
                }
                let plan = bits.iter().zip(&seen).map(|(s, m)| if *m == 0 { 0 } else { 1 + (*s & 1) as u8 }).collect();
                self.cursors.insert(id, Self::make_cursor(None, (w, h), hot, plan, fg, bg));
            }
            94 => {
                self.fresh(c, id)?;
                let (sf, mf, sc, mc) = (r.u32()?, r.u32()?, r.u16()?, r.u16()?);
                let (fg, bg) = colors(r)?;
                let font = self.open_fonts.get(&sf).ok_or(XErr(BAD_FONT, sf))?.clone();
                let s = font.metrics(sc).and_then(|_| font.glyph(sc)).ok_or(XErr(BAD_VALUE, sc as u32))?;
                let m = if mf == 0 { None } else { self.open_fonts.get(&mf).ok_or(XErr(BAD_FONT, mf))?.glyph(mc) };
                // Both glyphs are placed by their origins: that is the hot spot.
                let all = m.as_ref().map_or(s.m, |m| Metrics { lsb: s.m.lsb.min(m.m.lsb), rsb: s.m.rsb.max(m.m.rsb), ascent: s.m.ascent.max(m.m.ascent), descent: s.m.descent.max(m.m.descent), width: 0 });
                let (w, h) = ((all.rsb - all.lsb).max(1), (all.ascent + all.descent).max(1));
                let bit = |g: &crate::font::Glyph, x: i32, y: i32| {
                    let (gx, gy, gw) = (x + all.lsb - g.m.lsb, y - all.ascent + g.m.ascent, g.m.rsb - g.m.lsb);
                    gx >= 0 && gx < gw && gy >= 0 && gy < g.m.ascent + g.m.descent && g.bits[(gy * gw + gx) as usize] != 0
                };
                let plan = (0..w * h)
                    .map(|i| (i % w, i / w))
                    .map(|(x, y)| match &m {
                        Some(m) if !bit(m, x, y) => 0,
                        _ => 1 + bit(&s, x, y) as u8,
                    })
                    .collect();
                let standard = (font.name == "cursor").then_some(sc);
                let hot = ((-all.lsb).clamp(0, w - 1), all.ascent.clamp(0, h - 1));
                self.cursors.insert(id, Self::make_cursor(standard, (w, h), hot, plan, fg, bg));
            }
            95 => {
                self.cursors.remove(&id).ok_or(XErr(BAD_CURSOR, id))?;
            }
            96 => {
                let (fg, bg) = colors(r)?;
                let old = self.cursors.get(&id).ok_or(XErr(BAD_CURSOR, id))?.clone();
                let d = &old.def;
                if old.plan.is_empty() {
                    return Ok(());
                }
                // Windows that use it show the new colours too.
                let new = Self::make_cursor(d.standard, (d.w, d.h), d.hot, old.plan.clone(), fg, bg);
                self.wins.values_mut().filter(|w| w.cursor.as_ref().is_some_and(|c| Rc::ptr_eq(c, &old))).for_each(|w| w.cursor = Some(new.clone()));
                self.cursors.insert(id, new);
                self.update_cursor();
            }
            _ => {
                // QueryBestSize: the drawable comes first, and any size will do (cursors up to 64).
                self.drawable_depth(id)?;
                let (w, h) = (r.u16()?, r.u16()?);
                let max = if arg == 0 { 64 } else { u16::MAX };
                self.reply(c, 0, |r| {
                    r.u16(w.min(max)).u16(h.min(max));
                });
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ keyboard

    pub fn keyboard_request(&mut self, c: u32, op: u8, arg: u8, r: &mut Rd) -> XResult {
        match op {
            100 => {
                let (first, per) = (r.u8()? as usize, r.u8()? as usize);
                r.skip(2)?;
                if first < crate::keys::MIN as usize || first + arg as usize > 256 || per == 0 {
                    return Err(XErr(BAD_VALUE, first as u32));
                }
                for k in first..first + arg as usize {
                    let mut s = [0; 4];
                    for i in 0..per {
                        let v = r.u32()?;
                        if i < 4 {
                            s[i] = v;
                        }
                    }
                    self.keymap.syms[k] = s;
                }
                self.mapping_changed(1, first as u8, arg);
            }
            101 => {
                let (first, n) = (r.u8()? as usize, r.u8()? as usize);
                if first < crate::keys::MIN as usize || first + n > 256 {
                    return Err(XErr(BAD_VALUE, first as u32));
                }
                let syms = self.keymap.syms[first..first + n].to_vec();
                self.reply(c, 4, |r| {
                    r.zero(24);
                    syms.iter().flatten().for_each(|s| {
                        r.u32(*s);
                    });
                });
            }
            103 => self.reply(c, 1, |r| {
                r.u32(0).u8(0).u8(50).u16(400).u16(100).u16(0).bytes(&[255; 32]);
            }),
            104 => self.bell(arg as i8 as i32),
            106 => self.reply(c, 0, |r| {
                r.u16(2).u16(1).u16(4);
            }),
            116 => {
                self.reply(c, 0, |_| {});
                self.mapping_changed(2, 0, 0);
            }
            117 => self.reply(c, 7, |r| {
                r.zero(24).bytes(&[1, 2, 3, 4, 5, 6, 7]);
            }),
            118 => {
                let keys = r.bytes(arg as usize * 8)?;
                for (i, m) in self.keymap.mods.iter_mut().enumerate() {
                    *m = keys[i * arg as usize..][..arg as usize].iter().copied().filter(|k| *k != 0).collect();
                }
                self.reply(c, 0, |_| {});
                self.mapping_changed(0, 0, 0);
            }
            119 => {
                let mods = self.keymap.mods.clone();
                let per = mods.iter().map(|m| m.len()).max().unwrap_or(0).max(1);
                self.reply(c, per as u8, |r| {
                    r.zero(24);
                    for m in &mods {
                        r.bytes(m).zero(per - m.len());
                    }
                });
            }
            // ChangeKeyboardControl and ChangePointerControl: the computer's own settings stay.
            _ => {}
        }
        Ok(())
    }

    // ------------------------------------------------------------ the rest

    pub fn misc_request(&mut self, c: u32, op: u8, arg: u8, r: &mut Rd) -> XResult {
        match op {
            107 | 115 => {}
            108 => {
                let s = self.saver;
                self.reply(c, 0, |r| {
                    r.u16(s.0).u16(s.1).u8(s.2).u8(s.3);
                });
            }
            109 | 111 if !self.clients[&c].local => return Err(XErr(BAD_ACCESS, 0)),
            109 => {
                let family = r.u8()?;
                r.skip(1)?;
                let n = r.u16()? as usize;
                let b = r.bytes(n)?;
                let ip = match (family, n) {
                    (0, 4) => std::net::IpAddr::from(<[u8; 4]>::try_from(b).unwrap()),
                    (6, 16) => std::net::IpAddr::from(<[u8; 16]>::try_from(b).unwrap()),
                    _ => return Err(XErr(BAD_VALUE, family as u32)),
                };
                self.cfg.allow.retain(|a| *a != ip);
                if arg == 0 {
                    self.cfg.allow.push(ip);
                }
            }
            110 => {
                let (on, hosts) = (self.cfg.access_control, self.cfg.allow.clone());
                self.reply(c, on as u8, |r| {
                    r.u16(hosts.len() as u16).zero(22);
                    for h in &hosts {
                        match h {
                            std::net::IpAddr::V4(a) => r.u8(0).u8(0).u16(4).bytes(&a.octets()),
                            std::net::IpAddr::V6(a) => r.u8(6).u8(0).u16(16).bytes(&a.octets()),
                        };
                    }
                });
            }
            111 => self.cfg.access_control = arg != 0,
            112 => {
                if arg > 2 {
                    return Err(XErr(BAD_VALUE, arg as u32));
                }
                self.clients.get_mut(&c).unwrap().close_mode = arg;
            }
            113 => {
                let id = r.u32()?;
                if id == 0 {
                    for k in self.kept.iter().filter(|k| k.1 == 2).map(|k| k.0).collect::<Vec<_>>() {
                        self.free_all(k);
                    }
                    return Ok(());
                }
                let owner = Self::owner_of(id);
                if self.kept.iter().any(|k| k.0 == owner) {
                    self.free_all(owner);
                } else if owner != 0 && self.clients.contains_key(&owner) {
                    self.close(owner);
                } else {
                    return Err(XErr(BAD_VALUE, id));
                }
            }
            _ => {
                // RotateProperties
                let w = self.win_arg(r)?;
                let (n, by) = (r.u16()? as i32, r.i16()?);
                let mut names = vec![];
                for _ in 0..n {
                    names.push(self.atom_arg(r)?);
                }
                let props = &mut self.wins.get_mut(&w).unwrap().props;
                let at: Vec<usize> = names.iter().filter_map(|a| props.iter().position(|p| p.name == *a)).collect();
                if at.len() != names.len() {
                    return Err(XErr(BAD_MATCH, 0));
                }
                if n > 0 && by.rem_euclid(n) != 0 {
                    at.iter().enumerate().for_each(|(i, p)| props[*p].name = names[(i as i32 + by).rem_euclid(n) as usize]);
                    names.iter().for_each(|a| self.property_event(w, *a, false));
                }
            }
        }
        Ok(())
    }

    pub fn query_extension(&mut self, c: u32, r: &mut Rd) -> XResult {
        let n = r.u16()? as usize;
        r.skip(2)?;
        let name = r.bytes(n)?;
        let e = EXTENSIONS.iter().find(|e| e.0.as_bytes() == name);
        self.reply(c, 0, |r| {
            let (major, event, error) = e.map_or((0, 0, 0), |e| (e.1, e.2, e.3));
            r.u8(e.is_some() as u8).u8(major).u8(event).u8(error);
        });
        Ok(())
    }
    pub fn list_extensions(&mut self, c: u32) -> XResult {
        self.reply(c, EXTENSIONS.len() as u8, |r| {
            r.zero(24);
            for e in EXTENSIONS {
                r.u8(e.0.len() as u8).bytes(e.0.as_bytes());
            }
        });
        Ok(())
    }
    pub fn big_requests(&mut self, c: u32, _minor: u8) -> XResult {
        self.clients.get_mut(&c).unwrap().big = true;
        self.reply(c, 0, |r| {
            r.u32((crate::net::MAX_REQUEST / 4) as u32);
        });
        Ok(())
    }
    pub fn xc_misc(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        let free = |s: &Self, want: usize| -> Vec<u32> {
            // From the end: the client counts up from the start itself.
            (0..1u32 << ID_BITS).rev().map(|i| c << ID_BITS | i).filter(|i| s.fresh(c, *i).is_ok()).take(want).collect()
        };
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u16(1).u16(1);
            }),
            1 => {
                let used = self.wins.keys().chain(self.pixmaps.keys()).chain(self.gcs.keys()).chain(self.open_fonts.keys()).chain(self.cursors.keys()).chain(self.cmaps.keys());
                let more = self.ext.numbers(c);
                let mut ids: Vec<u32> = used.copied().chain(more).filter(|i| Self::owner_of(*i) == c).map(|i| i & ((1 << ID_BITS) - 1)).collect();
                ids.extend([0, 1 << ID_BITS]);
                ids.sort();
                // The longest run of numbers between two that are used.
                let (start, n) = ids.windows(2).map(|p| (p[0] + 1, p[1].saturating_sub(p[0] + 1))).max_by_key(|g| g.1).unwrap();
                self.reply(c, 0, |r| {
                    r.u32(c << ID_BITS | start).u32(n);
                });
            }
            2 => {
                let n = r.u32()?.min(1 << 16) as usize;
                let v = free(self, n);
                self.reply(c, 0, |r| {
                    r.u32(v.len() as u32).zero(20);
                    v.iter().for_each(|i| {
                        r.u32(*i);
                    });
                });
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
}
