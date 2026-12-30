//! From places in the text to places on the page, and back.
use super::*;
use crate::layout::{mul, Item, Page};
use crate::text::Lay;

pub type M = [f64; 6];
/// A row on a page: the list it is in, its paragraph, and the matrix that takes the row's corner to the page.
#[derive(Clone)]
pub struct RowAt {
    pub page: usize,
    pub sec: usize,
    pub steps: Vec<Step>,
    pub para: usize,
    pub lay: Lay,
    pub row: usize,
    pub m: M,
}
#[derive(Clone, Debug)]
pub struct PlaceAt {
    pub sec: usize,
    pub steps: Vec<Step>,
    pub para: usize,
    pub ctrl: usize,
    pub list: Option<usize>,
    pub m: M,
    pub w: f64,
    pub h: f64,
}
fn go(m: &M, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5])
}
fn inverse(m: &M, x: f64, y: f64) -> (f64, f64) {
    let d = m[0] * m[4] - m[1] * m[3];
    let (x, y) = (x - m[2], y - m[5]);
    if d.abs() < 1e-9 { (0.0, 0.0) } else { ((m[4] * x - m[1] * y) / d, (m[0] * y - m[3] * x) / d) }
}

fn walk(items: &[Item], sec: usize, steps: &mut Vec<Step>, m: &M, row: &mut dyn FnMut(usize, &[Step], usize, &Lay, usize, M), place: &mut dyn FnMut(PlaceAt)) {
    for i in items {
        match i {
            Item::Row { lay, para, row: r, x, y } => row(sec, steps, *para as usize, lay, *r as usize, mul(m, &[1.0, 0.0, *x as f64, 0.0, 1.0, *y as f64])),
            Item::Group { items, x, y, step } => {
                let t = mul(m, &[1.0, 0.0, *x as f64, 0.0, 1.0, *y as f64]);
                inside(items, sec, steps, &t, *step, row, place);
            }
            Item::Turn { items, m: t, step, .. } => inside(items, sec, steps, &mul(m, t), *step, row, place),
            Item::Place { para, ctrl, list, x, y, w, h } => place(PlaceAt {
                sec, steps: steps.clone(), para: *para as usize, ctrl: *ctrl as usize, list: list.map(|l| l as usize),
                m: mul(m, &[1.0, 0.0, *x as f64, 0.0, 1.0, *y as f64]), w: *w as f64, h: *h as f64,
            }),
            _ => {}
        }
    }
}
fn inside(items: &[Item], sec: usize, steps: &mut Vec<Step>, m: &M, step: Option<Step>, row: &mut dyn FnMut(usize, &[Step], usize, &Lay, usize, M), place: &mut dyn FnMut(PlaceAt)) {
    match step {
        Some((u32::MAX, u32::MAX, s)) => walk(items, s as usize, steps, m, row, place),
        Some(s) => {
            steps.push(s);
            walk(items, sec, steps, m, row, place);
            steps.pop();
        }
        None => walk(items, sec, steps, m, row, place),
    }
}
fn page_rows(page: &Page, f: &mut dyn FnMut(usize, &[Step], usize, &Lay, usize, M)) {
    walk(&page.items, page.sec, &mut vec![], &IDENTITY, f, &mut |_| {});
}
pub fn page_places(page: &Page) -> Vec<PlaceAt> {
    let mut v = vec![];
    walk(&page.items, page.sec, &mut vec![], &IDENTITY, &mut |_, _, _, _, _, _| {}, &mut |p| v.push(p));
    v
}

/// What is under a point.
pub struct Hit {
    pub pos: Pos,
    pub eol: bool,
    pub obj: Option<Obj>,
    /// A cell: its table and number.
    pub cell: Option<(Obj, usize)>,
    /// "body", "header", "footer", "note", "margin".
    pub zone: &'static str,
}

impl Editor {
    pub fn layout(&mut self) -> &Layout {
        if self.lay.is_none() {
            let l = crate::layout::layout(&self.doc, &self.cache, self.total);
            self.total = l.pages.len() as u32;
            self.lay = Some(l);
        }
        self.lay.as_ref().unwrap()
    }
    /// The pages that may show a list.
    fn pages_of(&mut self, sec: usize, steps: &[Step], para: usize) -> Vec<usize> {
        let view = self.view_page;
        let kind = steps.first().and_then(|s| if s.0 >= MEMO { None } else { self.doc.ctrl(sec, &[], s.0 as usize, s.1 as usize) });
        let every = matches!(kind, Some(Ctrl::Header { .. })) || steps.first().is_some_and(|s| s.0 >= MEMO);
        let end = matches!(kind, Some(Ctrl::Note { .. }));
        let top = steps.first().map_or(para, |s| s.0 as usize);
        let l = self.layout();
        let mut v: Vec<usize> = l.pages.iter().enumerate().filter(|(_, p)| p.sec == sec && (every || p.paras.0 <= top && top <= p.paras.1)).map(|(i, _)| i).collect();
        if every {
            v.sort_by_key(|i| i.abs_diff(view));
        }
        if end {
            v.extend(l.pages.iter().enumerate().filter(|(_, p)| p.sec >= sec && p.paras.0 > top).map(|(i, _)| i));
        }
        v
    }
    /// All rows of a paragraph.
    pub fn rows_of(&mut self, pos: &Pos) -> Vec<RowAt> {
        let pages = self.pages_of(pos.sec, &pos.steps, pos.para);
        let every = pos.steps.first().is_some_and(|s| s.0 >= MEMO) || self.in_header(pos);
        let l = self.layout();
        let mut v = vec![];
        for i in pages {
            page_rows(&l.pages[i], &mut |sec, steps, para, lay, row, m| {
                if para == pos.para && sec == pos.sec && steps == pos.steps && !v.iter().any(|r: &RowAt| r.row == row && r.page == i) {
                    v.push(RowAt { page: i, sec, steps: steps.to_vec(), para, lay: lay.clone(), row, m });
                }
            });
            if every && !v.is_empty() {
                break;
            }
        }
        v
    }
    pub fn in_header(&self, p: &Pos) -> bool {
        p.steps.first().is_some_and(|s| s.0 < MEMO && matches!(self.doc.ctrl(p.sec, &[], s.0 as usize, s.1 as usize), Some(Ctrl::Header { .. })))
    }
    /// The row the caret stands in.
    pub fn row_at(&mut self, pos: &Pos, eol: bool) -> Option<RowAt> {
        let rows = self.rows_of(pos);
        let hit = |r: &&RowAt| { let w = &r.lay.rows[r.row]; w.from <= pos.off && pos.off <= w.to };
        let mut all = rows.iter().filter(hit);
        let first = all.next();
        let r = if eol { first } else { all.next_back().or(first) };
        r.or(rows.last()).cloned()
    }
    /// The caret as a line: page, top and bottom.
    pub fn caret(&mut self, pos: &Pos, eol: bool) -> Option<(usize, [f64; 4])> {
        let r = self.row_at(pos, eol)?;
        let w = &r.lay.rows[r.row];
        let x = r.lay.caret_x(r.row, pos.off) as f64;
        // As high as the letter before the caret.
        let size = self.doc.info.cs(self.pending.unwrap_or_else(|| self.doc.para(pos).map_or(0, |p| p.cs_at(pos.off.saturating_sub(1).min(p.len()))))).size as f64;
        let (top, bottom) = (w.base as f64 - size * 0.86, w.base as f64 + size * 0.16);
        let (a, b) = (go(&r.m, x, top), go(&r.m, x, bottom));
        Some((r.page, [a.0, a.1, b.0, b.1]))
    }
    /// The selection on pages `from..=to` as quadrangles.
    pub fn quads(&mut self, from: usize, to: usize) -> Vec<(usize, [f64; 8])> {
        let mut out = vec![];
        let ranges = self.ranges();
        let cells = self.sel.cells.clone();
        let l = self.layout();
        let quad = |m: &M, x0: f64, y0: f64, x1: f64, y1: f64| {
            let (a, b, c, d) = (go(m, x0, y0), go(m, x1, y0), go(m, x1, y1), go(m, x0, y1));
            [a.0, a.1, b.0, b.1, c.0, c.1, d.0, d.1]
        };
        for i in from..=to.min(l.pages.len().saturating_sub(1)) {
            if let Some(c) = &cells {
                for p in page_places(&l.pages[i]) {
                    if let Some(n) = p.list {
                        if p.sec == c.sec && p.steps == c.steps && p.para == c.para && p.ctrl == c.ctrl && c.list.contains(&n) {
                            out.push((i, quad(&p.m, 0.0, 0.0, p.w, p.h)));
                        }
                    }
                }
                continue;
            }
            page_rows(&l.pages[i], &mut |sec, steps, para, lay, row, m| {
                for r in &ranges {
                    if r.sec != sec || r.steps != steps || para < r.a.0 || para > r.b.0 {
                        continue;
                    }
                    let w = &lay.rows[row];
                    let a = if para == r.a.0 { r.a.1 } else { 0 };
                    let last = para == r.b.0;
                    let b = if last { r.b.1 } else { usize::MAX };
                    if b < w.from || a > w.to || b == w.from && !(b == 0 && !last) && a < b || a == w.to && w.to < lay.glyphs.len() {
                        continue;
                    }
                    let x0 = lay.caret_x(row, a.max(w.from)) as f64;
                    let mut x1 = lay.caret_x(row, b.min(w.to)) as f64;
                    if !last && w.to == lay.glyphs.len() {
                        x1 += 400.0;
                    }
                    if x1 > x0 {
                        out.push((i, quad(&m, x0, 0.0, x1, w.h as f64)));
                    }
                }
            });
        }
        out
    }
    /// The objects a selection holds, as (page, quadrangle).
    pub fn object_quads(&mut self) -> Vec<(usize, [f64; 8])> {
        let objs = self.sel.objs.clone();
        let mut out = vec![];
        for o in objs {
            let is_table = matches!(self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl), Some(Ctrl::Table(_)));
            let pos = Pos::new(o.sec, &o.steps, o.para, 0);
            for i in self.pages_of(pos.sec, &pos.steps, pos.para) {
                let l = self.layout();
                let v: Vec<PlaceAt> = page_places(&l.pages[i]).into_iter().filter(|p| p.sec == o.sec && p.steps == o.steps && p.para == o.para && p.ctrl == o.ctrl && p.list.is_some() == is_table).collect();
                let pts: Vec<(f64, f64)> = v.iter().flat_map(|p| [go(&p.m, 0.0, 0.0), go(&p.m, p.w, 0.0), go(&p.m, p.w, p.h), go(&p.m, 0.0, p.h)]).collect();
                if pts.is_empty() {
                    continue;
                }
                let f = |k: fn(f64, f64) -> f64, z: f64, g: fn(&(f64, f64)) -> f64| pts.iter().map(g).fold(z, k);
                let (x0, y0, x1, y1) = (f(f64::min, 1e12, |p| p.0), f(f64::min, 1e12, |p| p.1), f(f64::max, -1e12, |p| p.0), f(f64::max, -1e12, |p| p.1));
                out.push((i, [x0, y0, x1, y0, x1, y1, x0, y1]));
                if !is_table {
                    break;
                }
            }
        }
        out
    }

    /// What lies at a point of a page.
    pub fn hit(&mut self, page: usize, x: f64, y: f64) -> Option<Hit> {
        let head = self.sel.head.clone();
        let in_head = self.in_header(&head);
        let in_master = head.steps.first().is_some_and(|s| s.0 == MASTER);
        let deep = |doc: &Document, sec: usize, steps: &[Step]| -> (bool, bool, bool) {
            let Some(s) = steps.first() else { return (false, false, false) };
            if s.0 == MASTER {
                return (false, true, false);
            }
            match doc.ctrl(sec, &[], s.0 as usize, s.1 as usize) {
                Some(Ctrl::Header { .. }) => (true, false, false),
                _ => (false, false, steps.iter().enumerate().any(|(i, s)| matches!(doc.ctrl(sec, &steps[..i], s.0 as usize, s.1 as usize), Some(Ctrl::Note { .. })))),
            }
        };
        self.layout();
        let doc = &self.doc;
        let l = self.lay.as_ref()?;
        let p = l.pages.get(page)?;
        // Which layer answers.
        let wanted = |sec: usize, steps: &[Step]| {
            let (h, m, _) = deep(doc, sec, steps);
            if in_head { h } else if in_master { m } else { !h && !m }
        };
        let mut cell: Option<PlaceAt> = None;
        let mut obj: Option<PlaceAt> = None;
        for q in page_places(p) {
            if !wanted(q.sec, &q.steps) {
                continue;
            }
            let (u, v) = inverse(&q.m, x, y);
            if u < 0.0 || v < 0.0 || u > q.w || v > q.h {
                continue;
            }
            if q.list.is_some() {
                // The deepest cell; an object behind it gives way.
                cell = Some(q);
                obj = obj.filter(|o| o.steps.len() > cell.as_ref().unwrap().steps.len());
            } else {
                obj = Some(q);
            }
        }
        // Text boxes answer with their text, except close to their edge.
        let mut within: Vec<Step> = vec![];
        let mut sec = p.sec;
        if let Some(c) = &cell {
            within = c.steps.clone();
            within.push((c.para as u32, c.ctrl as u32, c.list.unwrap() as u32));
            sec = c.sec;
        }
        if let Some(o) = &obj {
            let (u, v) = inverse(&o.m, x, y);
            let edge = 450.0f64.min(o.w / 5.0).min(o.h / 5.0);
            let near = u < edge || v < edge || u > o.w - edge || v > o.h - edge;
            if !near {
                if let Some(Ctrl::Shape(s)) = doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) {
                    if !Ctrl::Shape(s.clone()).lists().iter().all(|n| *n == CAPTION) {
                        within = o.steps.clone();
                        within.push((o.para as u32, o.ctrl as u32, u32::MAX));
                        sec = o.sec;
                    }
                }
            }
        }
        // The nearest row of the list.
        let mut best: Option<(f64, RowAt)> = None;
        let look = |within: &[Step], best: &mut Option<(f64, RowAt)>| {
            page_rows(p, &mut |s, steps, para, lay, row, m| {
                if s != sec && within.is_empty() && !deep(doc, s, steps).2 || !wanted(s, steps) || steps.len() < within.len() {
                    return;
                }
                let same = steps.iter().zip(within).all(|(a, b)| a.0 == b.0 && a.1 == b.1 && (a.2 == b.2 || b.2 == u32::MAX));
                if !same {
                    return;
                }
                let w = &lay.rows[row];
                let (u, v) = inverse(&m, x, y);
                let dy = if v < 0.0 { -v } else if v > w.h as f64 { v - w.h as f64 } else { 0.0 };
                let dx = if u < 0.0 { -u } else if u > w.w as f64 { u - w.w as f64 } else { 0.0 };
                let d = dy * 4.0 + dx + (steps.len() - within.len()) as f64 * 3000.0;
                if best.as_ref().is_none_or(|b| d < b.0) {
                    *best = Some((d, RowAt { page, sec: s, steps: steps.to_vec(), para, lay: lay.clone(), row, m }));
                }
            });
        };
        look(&within, &mut best);
        if best.is_none() {
            look(&[], &mut best);
        }
        let as_obj = |o: &PlaceAt| Obj { sec: o.sec, steps: o.steps.clone(), para: o.para, ctrl: o.ctrl };
        let within_obj = within.last().is_some_and(|s| s.2 == u32::MAX);
        let obj = obj.filter(|_| !within_obj).map(|o| as_obj(&o));
        let cell = cell.map(|c| (as_obj(&c), c.list.unwrap()));
        let a = p.area;
        let (px, py) = (x as i32, y as i32);
        let g = &doc.sections[p.sec].def.page;
        let zone = if py < a[1] && py >= g.top - 400 { "header" } else if py > p.h - g.bottom - g.footer && py < p.h - g.bottom + 400 { "footer" } else if px < a[0] || px > a[0] + a[2] || py < a[1] || py > a[1] + a[3] { "margin" } else { "body" };
        match best {
            Some((_, r)) => {
                let (u, _) = inverse(&r.m, x, y);
                let off = r.lay.unit_at(r.row, u as f32);
                let w = &r.lay.rows[r.row];
                let eol = off == w.to && w.to < r.lay.glyphs.len();
                let zone = if deep(doc, r.sec, &r.steps).2 { "note" } else { zone };
                Some(Hit { pos: Pos { sec: r.sec, steps: r.steps, para: r.para, off }, eol, obj, cell, zone })
            }
            None => {
                let o = obj.clone()?;
                Some(Hit { pos: Pos::new(o.sec, &o.steps, o.para, 0), eol: false, obj, cell, zone })
            }
        }
    }
    /// The line between cells near a point: the table, whether it stands upright, the column (row) before it, its two
    /// ends on the page, and whether it is the table's own edge.
    pub fn edge(&mut self, page: usize, x: f64, y: f64, near: f64) -> Option<(Obj, bool, usize, [f64; 4], bool)> {
        self.layout();
        let p = self.lay.as_ref()?.pages.get(page)?;
        let mut best = None;
        for q in page_places(p) {
            let Some(k) = q.list else { continue };
            let Some(Ctrl::Table(t)) = self.doc.ctrl(q.sec, &q.steps, q.para, q.ctrl) else { continue };
            let Some(c) = t.cells.get(k) else { continue };
            let (u, v) = inverse(&q.m, x, y);
            if u < -near || v < -near || u > q.w + near || v > q.h + near { continue }
            let o = Obj { sec: q.sec, steps: q.steps.clone(), para: q.para, ctrl: q.ctrl };
            let line = |a: (f64, f64), b: (f64, f64)| { let (a, b) = (go(&q.m, a.0, a.1), go(&q.m, b.0, b.1)); [a.0, a.1, b.0, b.1] };
            let deep = q.steps.len();
            let mut put = |d: f64, r: (Obj, bool, usize, [f64; 4], bool)| if d <= near && best.as_ref().is_none_or(|b: &(usize, f64, _)| deep > b.0 || d < b.1) { best = Some((deep, d, r)) };
            if v >= 0.0 && v <= q.h {
                let n = (c.col + c.cs.max(1)) as usize;
                put((u - q.w).abs(), (o.clone(), true, n - 1, line((q.w, 0.0), (q.w, q.h)), n == t.cols as usize));
                if c.col == 0 && u.abs() <= near / 2.0 { put(u.abs(), (o.clone(), true, usize::MAX, line((0.0, 0.0), (0.0, q.h)), true)) }
            }
            if u >= 0.0 && u <= q.w {
                let n = (c.row + c.rs.max(1)) as usize;
                put((v - q.h).abs() + 1.0, (o.clone(), false, n - 1, line((0.0, q.h), (q.w, q.h)), n == t.rows as usize));
                if c.row == 0 && v.abs() <= near / 2.0 { put(v.abs() + 1.0, (o, false, usize::MAX, line((0.0, 0.0), (q.w, 0.0)), true)) }
            }
        }
        best.map(|b| b.2)
    }
    /// The header or footer shown at a point of a page.
    pub fn band_at(&mut self, page: usize, foot: bool) -> Option<Pos> {
        self.layout();
        let doc = &self.doc;
        let p = self.lay.as_ref()?.pages.get(page)?;
        let mut found = None;
        page_rows(p, &mut |sec, steps, _, _, _, _| {
            if let Some(s) = steps.first().filter(|s| s.0 < MEMO) {
                if matches!(doc.ctrl(sec, &[], s.0 as usize, s.1 as usize), Some(Ctrl::Header { foot: f, .. }) if *f == foot) && found.is_none() {
                    found = Some(Pos::new(sec, &steps[..1], 0, 0));
                }
            }
        });
        found
    }
    /// The page a place is shown on.
    pub fn page_of(&mut self, pos: &Pos) -> usize {
        match self.row_at(pos, false) {
            Some(r) => r.page,
            None => {
                let top = pos.steps.first().map_or(pos.para, |s| s.0 as usize);
                let sec = pos.sec;
                self.layout().pages.iter().position(|p| p.sec == sec && p.paras.1 >= top).unwrap_or(0)
            }
        }
    }
}
