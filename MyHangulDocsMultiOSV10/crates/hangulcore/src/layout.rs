//! Pages. The body flows through columns and pages; cells, text boxes, notes and headers are small flows of their
//! own whose results are kept by the number of the paragraph they belong to, so that typing sets one paragraph anew.
use crate::model::*;
use crate::text::*;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

pub const FAR: i32 = 1 << 28;

/// The way from an outer list to an inner one: paragraph, control, list.
pub type Step = (u32, u32, u32);

#[derive(Clone, Debug)]
pub enum Item {
    Row { lay: Lay, para: u32, row: u32, x: i32, y: i32 },
    /// Border and fill of a cell, a paragraph or a page.
    Frame { border: u16, x: i32, y: i32, w: i32, h: i32, fill: bool, lines: bool },
    /// A drawn object without its text: `path` leads to a part of a group.
    Draw { para: Arc<Para>, ctrl: u32, path: Rc<Vec<u16>>, m: [f64; 6] },
    Equation { para: Arc<Para>, ctrl: u32, x: i32, y: i32 },
    Form { para: Arc<Para>, ctrl: u32, x: i32, y: i32 },
    Rule { x0: i32, y0: i32, x1: i32, y1: i32, line: Line },
    Text { s: String, cs: u32, x: i32, y: i32, align: u8 },
    /// Other items, moved; `step` when they belong to an inner list.
    Group { items: Rc<Vec<Item>>, x: i32, y: i32, step: Option<Step> },
    /// Items under a matrix (turned text boxes, vertical text).
    Turn { items: Rc<Vec<Item>>, m: [f64; 6], step: Option<Step>, upright: bool },
    /// Where an object stands: for pointing at it. `list` is set for cells.
    Place { para: u32, ctrl: u32, list: Option<u32>, x: i32, y: i32, w: i32, h: i32 },
}

/// The three layers of a page.
#[derive(Clone, Debug, Default)]
pub struct Layers {
    pub back: Vec<(i32, Item)>,
    pub body: Vec<Item>,
    pub front: Vec<(i32, Item)>,
}
impl Layers {
    fn put(&mut self, wrap: u32, z: i32, item: Item) {
        match wrap {
            2 => self.back.push((z, item)),
            3 => self.front.push((z, item)),
            _ => self.body.push(item),
        }
    }
    fn flat(mut self) -> Vec<Item> {
        self.back.sort_by_key(|i| i.0);
        self.front.sort_by_key(|i| i.0);
        let mut v: Vec<Item> = self.back.into_iter().map(|i| i.1).collect();
        v.append(&mut self.body);
        v.extend(self.front.into_iter().map(|i| i.1));
        v
    }
    fn is_empty(&self) -> bool {
        self.back.is_empty() && self.body.is_empty() && self.front.is_empty()
    }
}

/// A note that belongs to the text above it: the way to its paragraph, and the control.
#[derive(Clone, Debug)]
pub struct NoteAt {
    pub steps: Vec<Step>,
    pub para: u32,
    pub ctrl: u32,
    pub at: Arc<Para>,
}
/// A small flow, from (0, 0).
#[derive(Debug, Default)]
pub struct Flow {
    pub items: Rc<Vec<Item>>,
    pub h: i32,
    pub notes: Vec<NoteAt>,
    pub next: Option<Cut>,
}

/// Where a flow goes on: paragraph, unit, objects already placed, and the rest of a table.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cut {
    pub para: usize,
    pub unit: usize,
    pub objs: usize,
    pub table: Option<Box<TableCut>>,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TableCut {
    pub row: usize,
    /// Cells that have begun: the rest, or nothing when all has been shown.
    pub cells: HashMap<usize, Option<Cut>>,
}

#[derive(Clone, Copy, Debug)]
struct Excl {
    x0: i32,
    x1: i32,
    y0: i32,
    y1: i32,
    /// 0 text on both sides, 1 left, 2 right, 3 the wider side, 9 none beside it.
    side: u32,
}
/// The rectangles objects are measured from.
#[derive(Clone, Copy, Debug, Default)]
struct Rect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}
struct Room {
    x: i32,
    w: i32,
    top: i32,
    bottom: i32,
    excl: Vec<Excl>,
    /// The same places with their true width, for the columns that follow.
    wide: Vec<Excl>,
    paper: Rect,
    page: Rect,
    body: bool,
    note_h: i32,
    notes: Vec<NoteAt>,
    /// The height the notes of this column take when these are added.
    note_w: i32,
}
impl Room {
    /// Keeps the text of this column off a stretch.
    fn block(&mut self, x: i32, w: i32, y0: i32, y1: i32) {
        self.wide.push(Excl { x0: x, x1: x + w, y0, y1, side: 9 });
        self.excl.push(Excl { x0: -FAR, x1: FAR, y0, y1, side: 9 });
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Why {
    Full,
    Column,
    Page,
    Zone,
}

pub struct Page {
    pub sec: usize,
    /// The number shown, and its place in the document.
    pub num: u32,
    pub w: i32,
    pub h: i32,
    pub items: Rc<Vec<Item>>,
    /// Text area.
    pub area: [i32; 4],
    /// First and last paragraph of the body on it.
    pub paras: (usize, usize),
}

struct TableLay {
    xs: Vec<i32>,
    /// Left and right edge of each cell.
    sides: Vec<(i32, i32)>,
    rows: Vec<i32>,
    cells: Vec<Rc<Flow>>,
    notes: Vec<NoteAt>,
}

/// Results that stay valid while paragraphs keep their numbers.
#[derive(Default)]
pub struct Cache {
    paras: HashMap<(u64, i32, u64), Lay>,
    /// Whether a paragraph shows page numbers.
    paged: HashMap<u64, bool>,
    tables: HashMap<(u64, usize, u64, i32), Rc<TableLay>>,
    flows: HashMap<(u64, usize, usize, u64, i32), Rc<Flow>>,
    eqns: HashMap<(String, i32), (i32, i32, f32)>,
    stamp: u64,
    used: u64,
}

pub struct Layout {
    pub pages: Vec<Page>,
    pub counted: Counted,
}

struct Maker<'a> {
    doc: &'a Document,
    counted: Counted,
    cache: &'a RefCell<Cache>,
    tab: i32,
    page: (u32, u32),
    sec: usize,
    /// Inside a cell whose lines stay one row each.
    tight: std::cell::Cell<bool>,
}

/// The heights of a table's rows as they are shown, and the least ones their contents need.
pub fn table_rows(doc: &Document, cache: &RefCell<Cache>, p: &Arc<Para>, n: usize, t: &Table) -> (Vec<i32>, Vec<i32>) {
    let m = Maker { doc, counted: crate::count::count(doc), cache, tab: 8000, page: (1, 1), sec: 0, tight: Default::default() };
    let l = m.table(p, n, t);
    let gap = t.gap as i32;
    let shown: Vec<i32> = l.rows.iter().map(|r| r - gap).collect();
    let mut least = vec![282; shown.len()];
    let mut order: Vec<usize> = (0..t.cells.len()).collect();
    order.sort_by_key(|i| t.cells[*i].rs);
    for i in order {
        let c = &t.cells[i];
        let pad = t.pad_of(c);
        // Upright writing takes its length from the cell: such a cell can be made as low as one likes.
        let need = if c.vertical() != 0 { 0 } else { l.cells[i].h + pad[2] + pad[3] };
        let range = c.row as usize..(c.row as usize + c.rs.max(1) as usize).min(least.len());
        let have: i32 = least[range.clone()].iter().sum::<i32>() + gap * (range.len() as i32 - 1).max(0);
        if let Some(last) = range.last() { least[last] += (need - have).max(0) }
    }
    (shown, least)
}

/// The size an equation came with holds until it is edited; a new one has none.
pub fn eqn_size(cache: &RefCell<Cache>, e: &Equation) -> (i32, i32, f32) {
    if e.common.w > 0 && e.common.h > 0 && e.baseline > 0 {
        return (e.common.w, e.common.h, e.baseline.min(100) as f32 / 100.0);
    }
    let k = (e.script.clone(), e.size);
    if let Some(v) = cache.borrow().eqns.get(&k) {
        return *v;
    }
    let b = crate::eqn::set(&e.script, e.size as f32);
    let v = (b.w.ceil() as i32, (b.up + b.down).ceil() as i32, if b.up + b.down > 0.0 { b.up / (b.up + b.down) } else { 0.85 });
    cache.borrow_mut().eqns.insert(k, v);
    v
}

pub fn layout(doc: &Document, cache: &RefCell<Cache>, last_total: u32) -> Layout {
    {
        let mut c = cache.borrow_mut();
        if c.stamp != crate::font::stamp() || c.paras.len() > 200_000 {
            *c = Cache { stamp: crate::font::stamp(), ..Default::default() };
        }
        c.used += 1;
    }
    let mut m = Maker { doc, counted: crate::count::count(doc), cache, tab: 8000, page: (1, last_total.max(1)), sec: 0, tight: Default::default() };
    let mut pages: Vec<Draft> = vec![];
    for s in 0..doc.sections.len() {
        m.sec = s;
        m.section(&mut pages);
    }
    m.page.1 = pages.len() as u32;
    let total = pages.len();
    let done = pages.into_iter().enumerate().map(|(i, d)| m.finish(d, i, total)).collect();
    Layout { pages: done, counted: m.counted }
}

/// A page whose body stands and whose header does not yet.
struct Draft {
    sec: usize,
    num: u32,
    layers: Layers,
    heads: [Option<(usize, u32)>; 2],
    feet: [Option<(usize, u32)>; 2],
    place: Option<(u8, u8, u16, u16, u16)>,
    hide: u32,
    area: Rect,
    paras: (usize, usize),
    first: bool,
    last: bool,
}

/// Do two borders of paragraphs look the same?
fn alike(a: Option<&BorderFill>, b: Option<&BorderFill>) -> bool {
    let (Some(a), Some(b)) = (a, b) else { return false };
    let ground = |f: &Fill| f.solid.as_ref().map(|s| (s.back, s.pattern.max(-1))).filter(|s| s.0 != NO_COLOR || s.1 >= 0);
    a.sides == b.sides && ground(&a.fill) == ground(&b.fill) && a.fill.grad == b.fill.grad && a.fill.image == b.fill.image
}

/// Place and width of the cells whose rows do not keep to the columns: their own widths fill the table side by side.
fn own_places(t: &Table, cols: &[i32]) -> Vec<Option<(i32, i32)>> {
    let near = |a: i32, b: i32| (a - b).abs() < 60;
    let mut v = vec![None; t.cells.len()];
    if t.cells.iter().all(|c| near(c.w, wide_of(cols, c))) {
        return v;
    }
    for r in 0..t.rows {
        let mut row: Vec<usize> = (0..t.cells.len()).filter(|i| t.cells[*i].row <= r && r < t.cells[*i].row + t.cells[*i].rs).collect();
        if row.iter().all(|i| near(t.cells[*i].w, wide_of(cols, &t.cells[*i]))) || !near(row.iter().map(|i| t.cells[*i].w).sum(), t.common.w) {
            continue;
        }
        row.sort_by_key(|i| t.cells[*i].col);
        let mut x = 0;
        for i in row {
            if t.cells[i].row == r {
                v[i] = Some((x, t.cells[i].w));
            }
            x += t.cells[i].w;
        }
    }
    v
}

/// The width of a cell from the columns it covers; the one written with it may be out of date.
fn wide_of(cols: &[i32], c: &Cell) -> i32 {
    let w: i32 = cols.iter().skip(c.col as usize).take(c.cs as usize).sum();
    if w + 60 > c.w { w } else { c.w }
}

/// Whether what a paragraph shows, in its tables and boxes too, depends on the page.
fn has_page_number(p: &Para) -> bool {
    p.ctrls.iter().any(|c| match c {
        Ctrl::AutoNum { kind: 0 | 6, .. } => true,
        Ctrl::Table(_) | Ctrl::Shape(_) => c.lists().into_iter().filter_map(|n| c.list(n)).flatten().any(|p| has_page_number(p)),
        _ => false,
    })
}

impl Maker<'_> {
    fn setter<'b>(&'b self, size: &'b dyn Fn(&Arc<Para>, usize) -> (i32, i32, f32)) -> Setter<'b> {
        Setter { info: &self.doc.info, counted: &self.counted, tab: self.tab, page: self.page, size, lines: Some(&self.doc.lines), tight: self.tight.get() }
    }
    fn set(&self, p: &Arc<Para>, w: i32) -> Lay {
        let k = (p.rev, if self.tight.get() { -w } else { w }, self.sum(p));
        if let Some(l) = self.cache.borrow().paras.get(&k) {
            return l.clone();
        }
        let eq = |p: &Arc<Para>, n: usize| self.object_size(p, n);
        let l = Rc::new(self.setter(&eq).set(p, w, 0, None));
        self.cache.borrow_mut().paras.insert(k, l.clone());
        l
    }
    /// The size of an object with its caption, and where its base line lies.
    fn object_size(&self, p: &Arc<Para>, n: usize) -> (i32, i32, f32) {
        let c = &p.ctrls[n];
        let Some(o) = c.common() else { return (0, 0, 0.85) };
        let (mut w, mut h, base) = match c {
            Ctrl::Table(t) => {
                let l = self.table(p, n, t);
                (*l.xs.last().unwrap(), l.rows.iter().sum(), 0.85)
            }
            Ctrl::Equation(e) => eqn_size(self.cache, e),
            _ => (o.w, o.h, 0.85),
        };
        if let Some(q) = c.caption() {
            match q.side {
                0 | 1 => w += q.width + q.gap as i32,
                _ => h += self.kept(p, n, CAPTION, w, &q.paras).h + q.gap as i32,
            }
        }
        (w, h, base)
    }
    fn paged(&self, p: &Para) -> bool {
        if p.ctrls.is_empty() {
            return false;
        }
        if let Some(b) = self.cache.borrow().paged.get(&p.rev) {
            return *b;
        }
        let b = has_page_number(p);
        self.cache.borrow_mut().paged.insert(p.rev, b);
        b
    }
    fn sum(&self, p: &Para) -> u64 {
        let s = self.counted.sums.get(&p.rev).copied().unwrap_or(0) ^ (self.tab as u64) << 40;
        if self.paged(p) { s ^ (self.page.0 as u64) << 20 ^ self.page.1 as u64 } else { s }
    }

    /// Sets a list of a cell or a box from (0, 0), as its attributes say.
    fn flow_as(&self, attr: u32, paras: &[Arc<Para>], w: i32, cut: Cut, limit: i32) -> Flow {
        let was = self.tight.replace(attr >> 3 & 3 == 1);
        let f = self.flow_from(paras, w, cut, limit);
        self.tight.set(was);
        f
    }
    fn flow_from(&self, paras: &[Arc<Para>], w: i32, cut: Cut, limit: i32) -> Flow {
        let page = Rect { x: 0, y: 0, w, h: limit.min(FAR) };
        let mut room = Room { x: 0, w, top: 0, bottom: limit, excl: vec![], wide: vec![], paper: page, page, body: false, note_h: 0, notes: vec![], note_w: 0 };
        let mut out = Layers::default();
        let (h, next) = self.run(paras, cut, &mut room, &mut out);
        // Objects beside the text may reach further down than the text.
        let h = room.excl.iter().filter(|e| e.y1 < FAR).fold(h, |h, e| h.max(e.y1));
        Flow { items: Rc::new(out.flat()), h, notes: room.notes, next: next.map(|n| n.0) }
    }

    /// Fills a room from `cut` on: the y below the last row, and where to go on.
    fn run(&self, paras: &[Arc<Para>], mut cut: Cut, room: &mut Room, out: &mut Layers) -> (i32, Option<(Cut, Why)>) {
        let mut y = room.top;
        let mut end = y;
        let start = cut.clone();
        let hide = room.body && self.doc.sections[self.sec].def.attr >> 19 & 1 == 1;
        let mut hidden = 0;
        while let Some(p) = paras.get(cut.para) {
            let mut pushed = false;
            let fresh = cut.unit == 0 && cut.objs == 0 && cut.table.is_none();
            let ps = self.doc.info.ps(p.ps);
            if fresh && cut != start && room.body {
                let why = if p.brk & 4 != 0 || ps.page_before() == 1 { Some(Why::Page) } else if p.brk & 8 != 0 { Some(Why::Column) } else if p.brk & 2 != 0 || p.ctrls.iter().any(|c| matches!(c, Ctrl::Columns(_))) { Some(Why::Zone) } else { None };
                if let Some(w) = why {
                    return (if w == Why::Zone { y.max(end) } else { end }, Some((cut, w)));
                }
            }
            // Tables of paragraphs before push this one down.
            if fresh {
                room.excl.retain(|e| e.y1 > y);
                while let Some(e) = room.excl.iter().find(|e| e.side == 9 && e.y0 <= y && y < e.y1 && e.x0 < room.x + room.w && room.x < e.x1) {
                    y = e.y1;
                    pushed = true;
                    room.excl.retain(|e| e.y1 > y);
                }
            }
            // Objects are measured from the paragraph without the space before it.
            let outer = y;
            if fresh && !pushed {
                y += ps.before / 2;
            }
            // Paragraphs that want to stay together.
            if fresh && room.body && y > room.top && (ps.keep_lines() == 1 || ps.keep_next() == 1) && p.ctrls.iter().all(|c| c.common().is_none()) {
                let mut need = self.set(p, room.w).h;
                if ps.keep_next() == 1 {
                    if let Some(n) = paras.get(cut.para + 1) {
                        need += self.set(n, room.w).rows.first().map_or(0, |r| r.h);
                    }
                }
                if y + need > self.floor(room) && need < room.bottom - room.top {
                    return (end, Some((cut, Why::Full)));
                }
            }
            let top = if fresh { outer } else { y };
            // Objects that do not stand in the line.
            let mut below = top;
            let floats: Vec<usize> = (0..p.ctrls.len()).filter(|i| p.ctrls[*i].common().is_some_and(|c| c.inline() == 0)).collect();
            // A paragraph of nothing but a table or another object between the text: its row takes no room of its own.
            let bare = p.text.iter().all(|u| u.c == OBJ) && p.ctrls.iter().all(|c| c.common().is_none_or(|o| o.inline() == 0))
                && p.ctrls.iter().any(|c| c.common().is_some_and(|o| o.wrap() == 1 && o.vrel() == 2));
            if bare && fresh {
                let lay = self.set(p, room.w);
                if let Some(r) = lay.rows.first() {
                    out.body.push(Item::Row { lay: lay.clone(), para: cut.para as u32, row: 0, x: room.x + r.x, y });
                }
            }
            let mut stop = None;
            for (k, n) in floats.iter().enumerate().skip(cut.objs) {
                match self.float(p, cut.para, *n, top, &mut below, room, out, cut.table.take()) {
                    Ok(None) => {}
                    Ok(Some(rest)) => {
                        stop = Some(Cut { para: cut.para, unit: cut.unit, objs: k, table: Some(Box::new(rest)) });
                        break;
                    }
                    Err(()) => {
                        stop = Some(Cut { para: cut.para, unit: cut.unit, objs: k, table: None });
                        break;
                    }
                }
            }
            if let Some(c) = stop {
                if c.objs == 0 && c.table.is_none() && bare && fresh {
                    // The whole paragraph goes over.
                    out.body.retain(|i| !matches!(i, Item::Row { para, .. } if *para == cut.para as u32));
                }
                return (end.max(below), Some((c, Why::Full)));
            }
            if bare {
                if fresh {
                    y += self.set(p, room.w).rows.first().map_or(0, |r| r.h + r.gap) + ps.after / 2;
                }
                end = end.max(below);
                cut = Cut { para: cut.para + 1, ..Default::default() };
                continue;
            }
            // The rows.
            let plain = room.excl.is_empty() && cut.unit == 0;
            let lay = if plain { self.set(p, room.w) } else { self.beside(p, cut.unit, y, room) };
            let shift = if plain { y } else { 0 };
            let mut from = 0;
            let mut row_end = y;
            let n = lay.rows.len();
            let border = self.doc.info.border(ps.border).filter(|b| !b.fill.is_none() && b.fill.solid.as_ref().is_none_or(|s| s.back != NO_COLOR || s.pattern >= 0) || b.sides.iter().any(|s| s.kind > 0)).map(|_| ps.border);
            let box_top = lay.rows.first().map_or(y, |r| r.y + shift);
            let slot = border.map(|_| { out.body.push(Item::Rule { x0: 0, y0: 0, x1: 0, y1: 0, line: Line::default() }); out.body.len() - 1 });
            while from < n {
                let r = &lay.rows[from];
                let ry = r.y + shift;
                let notes = self.row_notes(p, cut.para, r);
                let add = if room.body && !notes.is_empty() { self.notes_height(&notes, room) } else { 0 };
                let floor = self.floor(room) - add;
                // Up to two empty paragraphs vanish at the edge when the section says so.
                let low = if hide && ry + r.h > floor && p.text.is_empty() && hidden < 2 { hidden += 1; 0 } else { ry + r.h };
                if low > floor && (ry > room.top || from > 0 || y > room.top) && room.bottom < FAR {
                    break;
                }
                room.note_h += add;
                room.notes.extend(notes);
                self.row_objects(p, cut.para, &lay, from, room.x + r.x, ry, out);
                out.body.push(Item::Row { lay: lay.clone(), para: cut.para as u32, row: from as u32, x: room.x + r.x, y: ry });
                row_end = ry + r.h;
                y = ry + r.h + r.gap;
                from += 1;
            }
            // Widows and orphans: never a single row alone.
            if from < n && ps.widow() == 1 && n > 2 && room.body {
                let drop = if from == 1 { 1 } else if n - from == 1 && from > 2 { 1 } else { 0 };
                for _ in 0..drop {
                    while let Some(i) = out.body.pop() {
                        if matches!(i, Item::Row { .. }) {
                            break;
                        }
                    }
                    from -= 1;
                }
            }
            if let (Some(i), Some(b)) = (slot, border) {
                let pad = ps.pad.map(|v| v as i32);
                // At the margins of the paragraph, or as wide as the column.
                let inset = if ps.border_margin() == 1 { (ps.left / 2, ps.right / 2) } else { (0, 0) };
                let (x, w) = (room.x + inset.0 - pad[0], room.w - inset.0 - inset.1 + pad[0] + pad[1]);
                // Neighbours with the same border share one frame.
                let same = |q: Option<&Arc<Para>>| q.is_some_and(|q| { let o = self.doc.info.ps(q.ps); (o.border == ps.border || alike(self.doc.info.border(o.border), self.doc.info.border(ps.border))) && o.join_border() == 1 && o.border_margin() == ps.border_margin() && (ps.border_margin() == 0 || o.left == ps.left && o.right == ps.right) });
                let (up, down) = (ps.join_border() == 1 && fresh && cut.para > 0 && same(paras.get(cut.para - 1)), ps.join_border() == 1 && from == n && same(paras.get(cut.para + 1)));
                // What goes on in another column stays open there.
                let (open, more) = (up || !fresh, down || from < n);
                let a = box_top - if up { ps.before / 2 } else { pad[2] };
                // A coloured ground without lines goes on to the next row.
                let bare = self.doc.info.border(b).is_some_and(|b| b.sides.iter().all(|s| s.kind == 0));
                let z = if down { y + ps.after / 2 } else if bare { y + pad[3] } else { row_end + pad[3] };
                if from > 0 {
                    out.body[i] = Item::Frame { border: b, x, y: a, w, h: z - a, fill: true, lines: !open && !more };
                    if open || more {
                        let bf = self.doc.info.border(b).unwrap();
                        let mut line = |k: usize, x0, y0, x1, y1| if bf.sides[k].kind > 0 { out.body.push(Item::Rule { x0, y0, x1, y1, line: bf.sides[k] }) };
                        line(0, x, a, x, z);
                        line(1, x + w, a, x + w, z);
                        if !open { line(2, x, a, x + w, a) }
                        if !more { line(3, x, z, x + w, z) }
                    }
                }
            }
            end = end.max(row_end).max(below);
            if from < n {
                // Objects of the paragraph have been placed with its first rows.
                let unit = lay.rows[from].from;
                let c = Cut { para: cut.para, unit, objs: if from == 0 && below == top { 0 } else { floats.len() }, table: None };
                return (end, Some((c, Why::Full)));
            }
            y += ps.after / 2;
            cut = Cut { para: cut.para + 1, ..Default::default() };
        }
        // The gap below the last row does not count in a cell or a box.
        (if room.body { end.max(y) } else { end }, None)
    }

    fn floor(&self, room: &Room) -> i32 {
        room.bottom - room.note_h
    }

    /// Rows of a paragraph next to objects; their y is that of the room.
    fn beside(&self, p: &Arc<Para>, unit: usize, y: i32, room: &Room) -> Lay {
        let eq = |p: &Arc<Para>, n: usize| self.object_size(p, n);
        let base = room.x;
        let place = |ry: i32, h: i32| -> (i32, i32, i32) {
            let mut y0 = ry + y;
            'again: for _ in 0..200 {
                let (mut a, mut b) = (base, base + room.w);
                for e in &room.excl {
                    if e.y0 < y0 + h && y0 < e.y1 && e.x0 < b && a < e.x1 {
                        let (l, r) = (e.x0 - a, b - e.x1);
                        let left = match e.side { 9 => false, 1 => true, 2 => false, _ => l >= r };
                        let free = match e.side { 9 => 0, 1 => l, 2 => r, _ => l.max(r) };
                        if free < 2000 {
                            y0 = e.y1;
                            continue 'again;
                        }
                        if left { b = e.x0 } else { a = e.x1 }
                    }
                }
                return (y0 - y, a - base, b - a);
            }
            (y0 - y, 0, room.w)
        };
        let mut lay = self.setter(&eq).set(p, room.w, unit, Some(&place));
        lay.rows.iter_mut().for_each(|r| r.y += y);
        Rc::new(lay)
    }

    fn row_notes(&self, p: &Arc<Para>, para: usize, r: &Row) -> Vec<NoteAt> {
        if p.ctrls.is_empty() {
            return vec![];
        }
        let mut n = p.ctrl_index(r.from);
        let mut v = vec![];
        for u in &p.text[r.from..r.to] {
            if u.c != OBJ {
                continue;
            }
            match &p.ctrls[n] {
                Ctrl::Note { end: false, .. } => v.push(NoteAt { steps: vec![], para: para as u32, ctrl: n as u32, at: p.clone() }),
                Ctrl::Table(t) if t.common.inline() == 1 => {
                    let l = self.table(p, n, t);
                    v.extend(l.notes.iter().cloned().map(|mut q| { q.steps.iter_mut().take(1).for_each(|s| s.0 = para as u32); q }));
                }
                _ => {}
            }
            n += 1;
        }
        v
    }
    fn note_flow(&self, n: &NoteAt, w: i32) -> Rc<Flow> {
        let Some(Ctrl::Note { paras, .. }) = n.at.ctrls.get(n.ctrl as usize) else { return Default::default() };
        self.kept(&n.at, n.ctrl as usize, 0, w, paras)
    }
    fn notes_height(&self, notes: &[NoteAt], room: &Room) -> i32 {
        let s = &self.doc.sections[self.sec].def.footnote;
        let mut h = if room.notes.is_empty() { s.gap_above as i32 + s.gap_below as i32 } else { s.gap_between as i32 };
        for (i, n) in notes.iter().enumerate() {
            h += self.note_flow(n, room.note_w).h + if i > 0 { s.gap_between as i32 } else { 0 };
        }
        h
    }
    /// The flow of an inner list, kept with its paragraph.
    fn kept(&self, p: &Arc<Para>, ctrl: usize, list: usize, w: i32, paras: &[Arc<Para>]) -> Rc<Flow> {
        self.kept_as(0, p, ctrl, list, w, paras)
    }
    fn kept_as(&self, attr: u32, p: &Arc<Para>, ctrl: usize, list: usize, w: i32, paras: &[Arc<Para>]) -> Rc<Flow> {
        let k = (p.rev, ctrl, list, self.sum(p), w);
        let paged = paras.iter().any(|p| self.paged(p));
        if !paged {
            if let Some(f) = self.cache.borrow().flows.get(&k) {
                return f.clone();
            }
        }
        let f = Rc::new(self.flow_as(attr, paras, w, Cut::default(), FAR));
        if !paged {
            self.cache.borrow_mut().flows.insert(k, f.clone());
        }
        f
    }

    /// Objects that stand in a row.
    fn row_objects(&self, p: &Arc<Para>, para: usize, lay: &Lay, row: usize, x: i32, y: i32, out: &mut Layers) {
        if lay.inline.is_empty() {
            return;
        }
        let r = &lay.rows[row];
        for i in r.from..r.to {
            let Some(Inline::Object { h, base, dx, dy, .. }) = lay.inline.get(&i) else { continue };
            let n = p.ctrl_index(i);
            let ox = x + lay.glyphs[i].x.round() as i32 + dx;
            let oy = y + r.base - (*h as f32 * base).round() as i32 + dy;
            self.object(p, para, n, ox, oy, out);
        }
    }

    /// Draws an object with its caption at (x, y).
    fn object(&self, p: &Arc<Para>, para: usize, n: usize, mut x: i32, mut y: i32, out: &mut Layers) {
        let c = &p.ctrls[n];
        let common = c.common().unwrap();
        let (mut w, mut h) = (common.w, common.h);
        if let Ctrl::Table(t) = c {
            let l = self.table(p, n, t);
            (w, h) = (l.xs[l.xs.len() - 1], l.rows.iter().sum::<i32>());
        }
        if let Ctrl::Equation(e) = c {
            (w, h, _) = eqn_size(self.cache, e);
        }
        let wrap = if common.inline() == 1 { 0 } else { common.wrap() };
        if let Some(q) = c.caption() {
            let cw = match q.side { 0 | 1 => q.width, _ => w };
            let f = self.kept(p, n, CAPTION, cw, &q.paras);
            let gap = q.gap as i32;
            let (cx, cy) = match q.side {
                0 => { let v = (x, y); x += cw + gap; v }
                1 => (x + w + gap, y),
                2 => { let v = (x, y); y += f.h + gap; v }
                _ => (x, y + h + gap),
            };
            out.put(wrap, common.z, Item::Group { items: f.items.clone(), x: cx, y: cy, step: Some((para as u32, n as u32, CAPTION as u32)) });
        }
        match c {
            Ctrl::Table(t) => {
                let l = self.table(p, n, t);
                let (items, _, _) = self.pieces(para, n, t, &l, TableCut::default(), FAR, true);
                out.put(wrap, common.z, Item::Group { items: Rc::new(items), x, y, step: None });
            }
            Ctrl::Shape(s) => {
                let mut v = vec![];
                let m = place_matrix(&s.comp, x, y, w, h);
                self.comp(p, para, n, &s.comp, m, &mut vec![], &mut 0, &mut v);
                v.push(Item::Place { para: para as u32, ctrl: n as u32, list: None, x, y, w, h });
                out.put(wrap, common.z, Item::Group { items: Rc::new(v), x: 0, y: 0, step: None });
            }
            Ctrl::Equation(_) => {
                out.put(wrap, common.z, Item::Equation { para: p.clone(), ctrl: n as u32, x, y });
                out.put(wrap, common.z, Item::Place { para: para as u32, ctrl: n as u32, list: None, x, y, w, h });
            }
            Ctrl::Form(_) => {
                out.put(wrap, common.z, Item::Form { para: p.clone(), ctrl: n as u32, x, y });
                out.put(wrap, common.z, Item::Place { para: para as u32, ctrl: n as u32, list: None, x, y, w, h });
            }
            _ => {}
        }
    }

    /// The parts of a drawn object; its texts become turned flows.
    fn comp(&self, p: &Arc<Para>, para: usize, n: usize, c: &Comp, m: [f64; 6], path: &mut Vec<u16>, lists: &mut u32, out: &mut Vec<Item>) {
        if !matches!(c.geom, Geom::Group(_)) {
            out.push(Item::Draw { para: p.clone(), ctrl: n as u32, path: Rc::new(path.clone()), m });
        }
        if let Some(t) = &c.text {
            let list = *lists;
            *lists += 1;
            let (sx, sy) = ((m[0] * m[0] + m[3] * m[3]).sqrt(), (m[1] * m[1] + m[4] * m[4]).sqrt());
            // Letters are never stretched: the box is as wide as it looks.
            let (w, h) = ((c.ow as f64 * sx) as i32, (c.oh as f64 * sy) as i32);
            let unscale = [m[0] / sx.max(1e-9), m[1] / sy.max(1e-9), m[2], m[3] / sx.max(1e-9), m[4] / sy.max(1e-9), m[5]];
            // A mirrored box keeps its text readable.
            let mut u = unscale;
            if u[0] * u[4] - u[1] * u[3] < 0.0 {
                u = [-u[0], u[1], u[2] + u[0] * w as f64, -u[3], u[4], u[5] + u[3] * w as f64];
            }
            let pad = t.pad.map(|v| v as i32);
            let vertical = t.attr & 7 != 0;
            let (iw, ih) = if vertical { (h - pad[2] - pad[3], w - pad[0] - pad[1]) } else { (w - pad[0] - pad[1], h - pad[2] - pad[3]) };
            let f = self.kept_as(t.attr, p, n, list as usize, iw.max(400), &t.paras);
            let off = match t.attr >> 5 & 3 { 1 => (ih - f.h) / 2, 2 => ih - f.h, _ => 0 }.max(0);
            let step = Some((para as u32, n as u32, list));
            if vertical {
                let t = [0.0, -1.0, (w - pad[1] - off) as f64, 1.0, 0.0, pad[2] as f64];
                out.push(Item::Turn { items: f.items.clone(), m: mul(&u, &t), step, upright: true });
            } else {
                out.push(Item::Turn { items: f.items.clone(), m: mul(&u, &[1.0, 0.0, pad[0] as f64, 0.0, 1.0, (pad[2] + off) as f64]), step, upright: false });
            }
        }
        if let Geom::Group(parts) = &c.geom {
            for (i, q) in parts.iter().enumerate() {
                path.push(i as u16);
                self.comp(p, para, n, q, mul(&m, &matrix_of(q)), path, lists, out);
                path.pop();
            }
        }
    }

    /// Places an object beside, behind or between the text. The rest of a table, or an error when nothing fits.
    fn float(&self, p: &Arc<Para>, para: usize, n: usize, top: i32, below: &mut i32, room: &mut Room, out: &mut Layers, cut: Option<Box<TableCut>>) -> Result<Option<TableCut>, ()> {
        let c = &p.ctrls[n];
        let o = c.common().unwrap();
        let m = o.margin.map(|v| v as i32);
        let table = if let Ctrl::Table(t) = c { Some((t, self.table(p, n, t))) } else { None };
        let (mut w, mut h) = match &table {
            Some((_, l)) => (*l.xs.last().unwrap(), l.rows.iter().sum()),
            None => (o.w, o.h),
        };
        let mut above = 0;
        if let Some(q) = c.caption() {
            match q.side {
                0 | 1 => w += q.width + q.gap as i32,
                s => {
                    let ch = self.kept(p, n, CAPTION, w, &q.paras).h + q.gap as i32;
                    h += ch;
                    if s == 2 { above = ch }
                }
            }
        }
        let wrap = o.wrap();
        let col = Rect { x: room.x, y: room.top, w: room.w, h: room.bottom - room.top };
        let hr = match o.hrel() { 0 => room.paper, 1 => room.page, _ => col };
        let vr = match o.vrel() { 0 => room.paper, 1 => room.page, _ => Rect { y: top, h: 0, ..col } };
        let odd = self.page.0 % 2 == 1;
        let x = hr.x + match o.halign() { 0 => o.x, 1 => (hr.w - w) / 2 + o.x, 2 => hr.w - w - o.x, 3 => if odd { o.x } else { hr.w - w - o.x }, _ => if odd { hr.w - w - o.x } else { o.x } };
        let flowing = o.vrel() == 2 && wrap != 2 && wrap != 3;
        let mut y = vr.y + if flowing { m[2] } else { 0 } + match o.valign() { _ if o.vrel() == 2 => o.y, 0 | 3 => o.y, 1 => (vr.h - h) / 2 + o.y, _ => vr.h - h - o.y };
        if o.vrel() == 2 && wrap == 1 {
            // Objects one below the other do not share a place.
            y = y.max(*below + if *below > top { m[2] } else { 0 });
        }
        if cut.is_some() {
            y = room.top + m[2];
        }
        if flowing && o.overlap() == 0 && wrap != 1 {
            for e in room.excl.clone() {
                if e.x0 < x + w && x < e.x1 && e.y0 < y + h && y < e.y1 {
                    y = e.y1;
                }
            }
        }
        let floor = self.floor(room);
        if let Some((t, l)) = table.as_ref().filter(|(t, _)| flowing && wrap == 1 && (cut.is_some() || t.split() != 0 || y > room.top)) {
            // A table between the text may go over several pages.
            let first = cut.is_none();
            let fits = y + h <= floor;
            if !fits && room.bottom < FAR {
                if t.split() == 0 && y > room.top && first {
                    return Err(());
                }
                let c0 = if first { above } else { 0 };
                let (items, used, rest) = self.pieces(para, n, t, l, cut.map(|c| *c).unwrap_or_default(), floor - y - c0, y <= room.top + m[2]);
                if items.is_empty() {
                    return Err(());
                }
                if first && above > 0 {
                    self.caption(p, para, n, x, y, w, out);
                }
                let fin = rest.is_none();
                out.body.push(Item::Group { items: Rc::new(items), x, y: y + c0, step: None });
                let mut bottom = y + c0 + used;
                if fin && above == 0 && c.caption().is_some_and(|q| q.side == 3) {
                    self.caption(p, para, n, x, bottom + c.caption().unwrap().gap as i32, w, out);
                    bottom += h - l.rows.iter().sum::<i32>();
                }
                if fin {
                    room.block(x, w, y, bottom + m[3]);
                    *below = bottom + m[3];
                    self.take_notes(l, para, room);
                    return Ok(None);
                }
                *below = floor;
                return Ok(rest);
            }
            if !first {
                let (items, used, _) = self.pieces(para, n, t, l, *cut.unwrap(), FAR, true);
                out.body.push(Item::Group { items: Rc::new(items), x, y, step: None });
                let mut bottom = y + used;
                if let Some(q) = c.caption().filter(|q| q.side == 3) {
                    self.caption(p, para, n, x, bottom + q.gap as i32, w, out);
                    bottom += self.kept(p, n, CAPTION, w, &q.paras).h + q.gap as i32;
                }
                room.block(x, w, y, bottom + m[3]);
                *below = bottom + m[3];
                self.take_notes(l, para, room);
                return Ok(None);
            }
        }
        if room.body && flowing && y + h > floor && y > room.top && h <= room.bottom - room.top {
            // It does not fit any more: it goes over with its paragraph.
            if top > room.top || y > room.top {
                return Err(());
            }
        }
        if room.body && o.inside() == 1 && o.vrel() == 2 && wrap >= 2 && y + h > room.bottom {
            y = (room.bottom - h).max(room.top);
        }
        self.object(p, para, n, x, y, out);
        if let Some((_, l)) = &table {
            self.take_notes(l, para, room);
        }
        match wrap {
            1 => {
                room.block(x, w, y - m[2], y + h + m[3]);
                if flowing {
                    *below = (*below).max(y + h + m[3]);
                }
            }
            0 | 4 | 5 => {
                let e = Excl { x0: x - m[0], x1: x + w + m[1], y0: y - m[2], y1: y + h + m[3], side: o.side() };
                room.wide.push(e.clone());
                room.excl.push(e);
            }
            _ => {}
        }
        Ok(None)
    }
    fn take_notes(&self, l: &TableLay, para: usize, room: &mut Room) {
        let mut v = l.notes.clone();
        v.iter_mut().for_each(|n| n.steps.iter_mut().take(1).for_each(|s| s.0 = para as u32));
        if v.is_empty() {
            return;
        }
        if room.body {
            room.note_h += self.notes_height(&v, room);
        }
        room.notes.extend(v);
    }
    fn caption(&self, p: &Arc<Para>, para: usize, n: usize, x: i32, y: i32, w: i32, out: &mut Layers) {
        if let Some(q) = p.ctrls[n].caption() {
            let f = self.kept(p, n, CAPTION, w, &q.paras);
            out.body.push(Item::Group { items: f.items.clone(), x, y, step: Some((para as u32, n as u32, CAPTION as u32)) });
        }
    }

    // --- Tables ---------------------------------------------------------------------------------------------------

    fn table(&self, p: &Arc<Para>, n: usize, t: &Table) -> Rc<TableLay> {
        let k = (p.rev, n, self.sum(p), 0);
        if let Some(l) = self.cache.borrow().tables.get(&k) {
            return l.clone();
        }
        let gap = t.gap as i32;
        let mut xs = vec![0];
        let cols = t.col_widths();
        for w in &cols {
            xs.push(xs[xs.len() - 1] + (*w).max(0));
        }
        if t.cols == 0 {
            xs.push(t.common.w);
        }
        let mut rows = t.row_heights();
        let mut notes = vec![];
        let own = own_places(t, &cols);
        let cells: Vec<Rc<Flow>> = t.cells.iter().enumerate().map(|(i, c)| {
            let pad = t.pad_of(c);
            let w = if c.vertical() != 0 { c.h - pad[2] - pad[3] } else { own[i].map_or(wide_of(&cols, c), |x| x.1) - pad[0] - pad[1] };
            let f = Rc::new(self.flow_as(c.attr, &c.paras, w.max(300), Cut::default(), FAR));
            for q in &f.notes {
                let mut q = q.clone();
                q.steps.insert(0, (0, n as u32, i as u32));
                notes.push(q);
            }
            f
        }).collect();
        let need = |i: usize| { let c = &t.cells[i]; let pad = t.pad_of(c); if c.vertical() != 0 { c.h } else { cells[i].h + pad[2] + pad[3] } };
        for (i, c) in t.cells.iter().enumerate().filter(|(_, c)| c.rs == 1) {
            if let Some(r) = rows.get_mut(c.row as usize) {
                *r = (*r).max(need(i));
            }
        }
        let mut wide: Vec<usize> = (0..t.cells.len()).filter(|i| t.cells[*i].rs > 1).collect();
        wide.sort_by_key(|i| t.cells[*i].rs);
        for i in wide {
            let c = &t.cells[i];
            let range = c.row as usize..(c.row as usize + c.rs as usize).min(rows.len());
            let have: i32 = rows[range.clone()].iter().sum::<i32>() + gap * (range.len() as i32 - 1);
            if let Some(last) = range.last() {
                rows[last] += (need(i).max(c.h) - have).max(0);
            }
        }
        if gap > 0 {
            // Space between the cells: around each of them.
            rows.iter_mut().for_each(|r| *r += gap);
            let mut add = 0;
            xs.iter_mut().skip(1).for_each(|x| { add += gap; *x += add });
        }
        let last = xs.len() - 1;
        let sides = t.cells.iter().zip(&own).map(|(c, o)| {
            let (a, b) = (c.col as usize, c.col as usize + c.cs as usize);
            let wide = wide_of(&cols, c) + gap * c.cs as i32;
            o.map_or((xs[a.min(last)], xs[b.min(last)].max(xs[a.min(last)] + wide)), |(x, w)| (x + gap * a as i32, x + w + gap * b as i32))
        }).collect();
        let l = Rc::new(TableLay { xs, sides, rows, cells, notes });
        self.cache.borrow_mut().tables.insert(k, l.clone());
        l
    }

    /// The rows of a table that fit into `avail`: what is drawn, its height, and the rest.
    fn pieces(&self, para: usize, n: usize, t: &Table, l: &TableLay, cut: TableCut, avail: i32, must: bool) -> (Vec<Item>, i32, Option<TableCut>) {
        let rows = l.rows.len();
        let split = t.split() == 2;
        let mut parts: Vec<(usize, i32)> = vec![];
        let mut y = 0;
        // Title rows come again on every page.
        let going_on = cut.row > 0 || !cut.cells.is_empty();
        let mut titles = 0;
        if going_on && t.repeat() {
            while titles < cut.row && t.cells.iter().any(|c| c.row as usize == titles && c.title() == 1) {
                titles += 1;
            }
            let h: i32 = l.rows[..titles].iter().sum();
            if h * 2 > avail {
                titles = 0;
            } else {
                y = h;
            }
        }
        let head_h = y;
        let gaps = |i: usize| t.gap as i32 * t.cells[i].cs as i32;
        let wide = |i: usize| l.sides[i].1 - l.sides[i].0 - gaps(i);
        let rest_of = |i: usize, limit: i32| -> Flow {
            let c = &t.cells[i];
            let pad = t.pad_of(c);
            match cut.cells.get(&i) {
                Some(None) => Flow::default(),
                Some(Some(at)) => self.flow_as(c.attr, &c.paras, (wide(i) - pad[0] - pad[1]).max(300), at.clone(), limit),
                None if limit >= FAR => Flow { items: l.cells[i].items.clone(), h: l.cells[i].h, notes: vec![], next: None },
                None => self.flow_as(c.attr, &c.paras, (wide(i) - pad[0] - pad[1]).max(300), Cut::default(), limit),
            }
        };
        // Whole rows first.
        let mut r = cut.row;
        let mut next = None;
        while r < rows {
            let partly = r == cut.row && !cut.cells.is_empty();
            let h = if partly {
                // Only what is left of the cells counts.
                t.cells.iter().enumerate().filter(|(_, c)| c.row as usize == r && c.rs == 1).map(|(i, c)| { let pad = t.pad_of(c); rest_of(i, FAR).h + pad[2] + pad[3] }).max().unwrap_or(l.rows[r])
            } else {
                l.rows[r]
            };
            if y + h <= avail || avail >= FAR {
                parts.push((r, h));
                y += h;
                r += 1;
                continue;
            }
            let left = avail - y;
            let tall = left > 1500 && split || parts.is_empty() && must;
            if tall {
                let mut cells = HashMap::new();
                let mut shown = 0;
                let mut any = false;
                for (i, c) in t.cells.iter().enumerate() {
                    if !(c.row as usize <= r && r < c.row as usize + c.rs as usize) {
                        continue;
                    }
                    let pad = t.pad_of(c);
                    let before: i32 = parts.iter().filter(|q| q.0 >= c.row as usize).map(|q| q.1).sum();
                    let f = rest_of(i, (before + left - pad[2] - pad[3]).max(1));
                    any |= !f.items.is_empty() && f.next.as_ref() != cut.cells.get(&i).and_then(|c| c.as_ref());
                    shown = shown.max(f.h + pad[2] + pad[3] - before);
                    cells.insert(i, f.next);
                }
                if any || parts.is_empty() && must {
                    if cells.values().all(|c| c.is_none()) {
                        // Everything was shown; only the height did not fit.
                        parts.push((r, left.min(h)));
                        y += left.min(h);
                        next = (r + 1 < rows).then(|| TableCut { row: r + 1, cells: HashMap::new() });
                    } else {
                        parts.push((r, left));
                        y += left;
                        next = Some(TableCut { row: r, cells });
                    }
                    break;
                }
            }
            if parts.is_empty() {
                return (vec![], 0, Some(cut));
            }
            // Cells that began above and reach further down go on too.
            let mut cells = HashMap::new();
            for (i, c) in t.cells.iter().enumerate().filter(|(_, c)| (c.row as usize) < r && c.row as usize + c.rs as usize > r) {
                let pad = t.pad_of(c);
                let before: i32 = parts.iter().filter(|q| q.0 >= c.row as usize).map(|q| q.1).sum();
                cells.insert(i, rest_of(i, (before - pad[2] - pad[3]).max(1)).next);
            }
            next = Some(TableCut { row: r, cells });
            break;
        }
        // Draw.
        let mut v = vec![];
        let gap = t.gap as i32;
        let bottom = y;
        let xs = &l.xs;
        let cols = xs.len() - 1;
        v.push(Item::Place { para: para as u32, ctrl: n as u32, list: None, x: 0, y: 0, w: xs[cols], h: bottom });
        if t.border > 0 && gap > 0 {
            v.push(Item::Frame { border: t.border, x: 0, y: 0, w: xs[cols], h: bottom, fill: true, lines: true });
        }
        let mut tops = HashMap::new();
        let mut at = head_h;
        for (r, h) in &parts {
            tops.insert(*r, (at, *h));
            at += h;
        }
        let mut at = 0;
        let title_tops: HashMap<usize, (i32, i32)> = (0..titles).map(|r| { let v = (r, (at, l.rows[r])); at += l.rows[r]; v }).collect();
        let mut lines = vec![];
        for (tops, title) in [(&title_tops, true), (&tops, false)] {
            // Zones lie under the cells.
            for z in &t.zones {
                let ys: Vec<(i32, i32)> = (z.r0..=z.r1).filter_map(|r| tops.get(&(r as usize)).copied()).collect();
                if let (Some(a), Some(b)) = (ys.first(), ys.last()) {
                    let (x0, x1) = (xs[(z.c0 as usize).min(cols)], xs[(z.c1 as usize + 1).min(cols)]);
                    v.push(Item::Frame { border: z.border, x: x0, y: a.0, w: x1 - x0, h: b.0 + b.1 - a.0, fill: true, lines: false });
                    lines.push(Item::Frame { border: z.border, x: x0, y: a.0, w: x1 - x0, h: b.0 + b.1 - a.0, fill: false, lines: true });
                }
            }
            for (i, c) in t.cells.iter().enumerate() {
                let (r0, r1) = (c.row as usize, c.row as usize + c.rs as usize);
                let ys: Vec<(i32, i32)> = (r0..r1).filter_map(|r| tops.get(&r).copied()).collect();
                let (Some(a), Some(b)) = (ys.first(), ys.last()) else { continue };
                let (cy, ch) = (a.0 + gap / 2, b.0 + b.1 - a.0 - gap);
                let (x0, x1) = (l.sides[i].0 + gap / 2, l.sides[i].1 - gap / 2);
                if c.border > 0 {
                    v.push(Item::Frame { border: c.border, x: x0, y: cy, w: x1 - x0, h: ch, fill: true, lines: false });
                    lines.push(Item::Frame { border: c.border, x: x0, y: cy, w: x1 - x0, h: ch, fill: false, lines: true });
                }
                v.push(Item::Place { para: para as u32, ctrl: n as u32, list: Some(i as u32), x: x0, y: cy, w: x1 - x0, h: ch });
                let pad = t.pad_of(c);
                let step = Some((para as u32, n as u32, i as u32));
                if c.vertical() != 0 {
                    let f = &l.cells[i];
                    let iw = x1 - x0 - pad[0] - pad[1];
                    let off = match c.valign() { 1 => (iw - f.h) / 2, 2 => iw - f.h, _ => 0 }.max(0);
                    let m = [0.0, -1.0, (x1 - pad[1] - off) as f64, 1.0, 0.0, (cy + pad[2]) as f64];
                    v.push(Item::Turn { items: f.items.clone(), m, step, upright: true });
                    continue;
                }
                let whole = title || ys.len() == r1 - r0 && !cut.cells.contains_key(&i) && next.as_ref().is_none_or(|q| q.cells.get(&i).is_none_or(|c| c.is_none()));
                let f = if whole { Flow { items: l.cells[i].items.clone(), h: l.cells[i].h, ..Default::default() } } else {
                    let ends = next.as_ref().is_some_and(|q| q.cells.get(&i).is_some_and(|c| c.is_some()));
                    rest_of(i, if ends { (ch - pad[2] - pad[3]).max(1) } else { FAR })
                };
                let ih = ch - pad[2] - pad[3];
                let off = if whole { match c.valign() { 1 => (ih - f.h) / 2, 2 => ih - f.h, _ => 0 }.max(0) } else { 0 };
                v.push(Item::Group { items: f.items, x: x0 + pad[0], y: cy + pad[2] + off, step });
            }
        }
        v.extend(lines);
        (v, bottom, next)
    }

    // --- Body -----------------------------------------------------------------------------------------------------

    fn section(&mut self, pages: &mut Vec<Draft>) {
        let doc = self.doc;
        let sec = &doc.sections[self.sec];
        let d = &sec.def;
        self.tab = d.tab.max(200);
        let (pw, ph) = d.page.size();
        let mut num = if d.starts[0] > 0 { d.starts[0] as u32 } else { pages.last().map_or(doc.info.starts[0].max(1) as u32, |p| p.num + 1) };
        match d.attr >> 20 & 3 {
            1 if num % 2 == 1 => num += 1,
            2 if num % 2 == 0 => num += 1,
            _ => {}
        }
        let mut cols = sec.cols.clone();
        let mut cut = Cut::default();
        let mut heads: [Option<(usize, u32)>; 2] = [None, None];
        let mut feet: [Option<(usize, u32)>; 2] = [None, None];
        let mut place = None;
        // The end notes of the document come after its last paragraph, those of a section after the section.
        let last_sec = self.sec + 1 == doc.sections.len();
        let first_page = pages.len();
        let mut done = false;
        while !done {
            crate::util::progress(crate::util::Stage::Layout, cut.para.min(sec.paras.len()), sec.paras.len());
            self.page.0 = num;
            let g = &d.page;
            let facing = g.attr >> 1 & 3;
            let (mut left, mut right, mut top) = (g.left, g.right, g.top + g.header);
            match facing {
                0 => left += g.gutter,
                1 => {
                    if num % 2 == 0 {
                        std::mem::swap(&mut left, &mut right);
                        right += g.gutter;
                    } else {
                        left += g.gutter;
                    }
                }
                _ => top += g.gutter,
            }
            let area = Rect { x: left, y: top, w: (pw - left - right).max(2000), h: (ph - top - g.bottom - g.footer).max(2000) };
            let paper = Rect { x: 0, y: 0, w: pw, h: ph };
            let mut layers = Layers::default();
            let mut zone_top = area.y;
            let begin = cut.para;
            let mut note_h = 0;
            // Zones: stretches of the page with the same columns.
            loop {
                let mut left_over;
                let mut bottoms;
                let boxes = columns(&cols, area, num);
                let start = cut.clone();
                let mut limit = area.y + area.h - note_h;
                let mut tries = 0;
                let mut zone;
                let mut why;
                let mut low = zone_top;
                let mut used_notes;
                loop {
                    zone = Layers::default();
                    left_over = Some(start.clone());
                    bottoms = zone_top;
                    why = Why::Full;
                    used_notes = 0;
                    let mut notes = 0;
                    let mut wide: Vec<Excl> = vec![];
                    for (k, b) in boxes.iter().enumerate() {
                        let Some(c) = left_over.take() else { break };
                        let mut room = Room { x: b.0, w: b.1, top: zone_top, bottom: limit, excl: vec![], wide: vec![], paper, page: area, body: true, note_h: notes, notes: vec![], note_w: if boxes.len() > 1 { b.1 } else { area.w } };
                        // What was placed from an earlier column and reaches into this one.
                        let mut head = zone_top;
                        for e in wide.iter().filter(|e| e.x0 + 600 < b.0 + b.1 && b.0 + 600 < e.x1) {
                            if e.side == 9 {
                                if e.y0 <= head + 600 {
                                    head = head.max(e.y1);
                                }
                                // The column begins below it, objects as well.
                                room.excl.push(Excl { x0: -FAR, x1: FAR, y0: if e.y0 <= zone_top + 600 { zone_top } else { e.y0 }, ..e.clone() });
                            } else {
                                room.excl.push(e.clone());
                            }
                        }
                        let (y, next) = self.run(&sec.paras, c, &mut room, &mut zone);
                        wide.append(&mut room.wide);
                        bottoms = bottoms.max(y);
                        // Notes of an earlier stretch of the page stand below.
                        self.draw_notes(&mut room, b.0, b.1, area.y + area.h - note_h, &mut zone);
                        notes = 0;
                        used_notes = used_notes.max(room.note_h);
                        if let Some((c, w)) = next {
                            left_over = Some(c);
                            why = w;
                            if w == Why::Page || w == Why::Zone {
                                break;
                            }
                        }
                        if k > 0 && cols.line.kind > 0 {
                            let x = (boxes[k - 1].0 + boxes[k - 1].1 + b.0) / 2;
                            zone.body.push(Item::Rule { x0: x, y0: head, x1: x, y1: 0, line: cols.line });
                        }
                    }
                    // Balanced columns end at the same height when the text ends here.
                    let ends = left_over.is_none() || why == Why::Zone;
                    if cols.kind() == 1 && boxes.len() > 1 && ends && tries < 12 && bottoms - low > 600 {
                        let was = limit;
                        limit = if tries == 0 { zone_top + (bottoms - zone_top) / 2 + 200 } else { (low + bottoms.min(was)) / 2 };
                        tries += 1;
                        continue;
                    }
                    if tries > 0 && !ends && tries < 30 {
                        low = limit;
                        limit += ((area.y + area.h - limit) / 6).max(300);
                        tries += 1;
                        if limit <= area.y + area.h {
                            continue;
                        }
                    }
                    break;
                }
                for i in &mut zone.body {
                    if let Item::Rule { y1, line, .. } = i {
                        if *y1 == 0 && line.kind > 0 {
                            *y1 = bottoms;
                        }
                    }
                }
                // Headers and other page controls met in this stretch.
                let stop = left_over.clone().unwrap_or(Cut { para: sec.paras.len(), ..Default::default() });
                let _ = &stop;
                layers.back.append(&mut zone.back);
                layers.body.append(&mut zone.body);
                layers.front.append(&mut zone.front);
                note_h += used_notes;
                match left_over {
                    None => {
                        cut = Cut { para: sec.paras.len(), ..Default::default() };
                        done = true;
                        zone_top = bottoms;
                        break;
                    }
                    Some(c) => {
                        // Nothing could be placed at all: never stand still.
                        cut = c;
                        if why == Why::Zone && cut != start {
                            if let Some(p) = sec.paras.get(cut.para) {
                                if let Some(Ctrl::Columns(n)) = p.ctrls.iter().find(|c| matches!(c, Ctrl::Columns(_))) {
                                    cols = n.clone();
                                }
                            }
                            zone_top = bottoms;
                            if area.y + area.h - zone_top > 1500 {
                                continue;
                            }
                        }
                        if cut == start && zone_top == area.y {
                            cut = Cut { para: start.para + 1, ..Default::default() };
                            done = cut.para >= sec.paras.len();
                        }
                        break;
                    }
                }
            }
            let mut hide = 0;
            let seen = if done { sec.paras.len() } else { cut.para + (cut.unit > 0 || cut.objs > 0) as usize };
            let from = if begin == 0 { 0 } else { begin };
            for (i, p) in sec.paras[from..seen.max(from).min(sec.paras.len())].iter().enumerate() {
                for (n, c) in p.ctrls.iter().enumerate() {
                    let at = (from + i, n as u32);
                    match c {
                        Ctrl::Header { foot, apply, .. } => {
                            let list = if *foot { &mut feet } else { &mut heads };
                            if *apply != 1 { list[1] = Some(at) }
                            if *apply != 2 { list[0] = Some(at) }
                        }
                        Ctrl::PageNum { fmt, pos, before, after, dash, .. } => place = Some((*fmt, *pos, *before, *after, *dash)),
                        Ctrl::PageHide(h) => hide |= h,
                        Ctrl::NewNum { kind: 0, num: n } => num = *n as u32,
                        _ => {}
                    }
                }
            }
            pages.push(Draft { sec: self.sec, num, layers, heads, feet, place, hide, area, paras: (begin, seen.max(1) - 1), first: pages.len() == first_page, last: done });
            num += 1;
            let at_doc_end = d.endnote.attr >> 8 & 3 == 0;
            if done && (last_sec || !at_doc_end) {
                self.endnotes(pages, zone_top, area, at_doc_end);
            }
        }
    }

    fn endnotes(&mut self, pages: &mut Vec<Draft>, mut y: i32, area: Rect, whole: bool) {
        let doc = self.doc;
        let d = &doc.sections[self.sec].def;
        let range = if whole { 0..self.sec + 1 } else { self.sec..self.sec + 1 };
        let mut notes = vec![];
        fn find(paras: &[Arc<Para>], steps: &mut Vec<Step>, out: &mut Vec<NoteAt>) {
            for (i, p) in paras.iter().enumerate() {
                for (n, c) in p.ctrls.iter().enumerate() {
                    if matches!(c, Ctrl::Note { end: true, .. }) {
                        out.push(NoteAt { steps: steps.clone(), para: i as u32, ctrl: n as u32, at: p.clone() });
                        continue;
                    }
                    for l in c.lists() {
                        steps.push((i as u32, n as u32, l as u32));
                        find(c.list(l).unwrap(), steps, out);
                        steps.pop();
                    }
                }
            }
        }
        for s in range {
            if whole && doc.sections[s].def.endnote.attr >> 8 & 3 != 0 {
                continue;
            }
            let mut v = vec![];
            find(&doc.sections[s].paras, &mut vec![], &mut v);
            notes.extend(v.into_iter().map(|n| (s, n)));
        }
        if notes.is_empty() {
            return;
        }
        let s = &d.endnote;
        y += s.gap_above as i32;
        let floor = area.y + area.h;
        if s.line.kind > 0 && y < floor {
            let len = if s.line_len < 0 { area.w / 3 } else { s.line_len.min(area.w) };
            pages.last_mut().unwrap().layers.body.push(Item::Rule { x0: area.x, y0: y, x1: area.x + len, y1: y, line: s.line });
        }
        y += s.gap_below as i32;
        for (sec, n) in notes {
            let Some(Ctrl::Note { paras, .. }) = n.at.ctrls.get(n.ctrl as usize) else { continue };
            let mut cut = Some(Cut::default());
            while let Some(c) = cut {
                let f = self.flow_from(paras, area.w, c.clone(), (floor - y).max(1));
                let stuck = f.next.as_ref() == Some(&c) || f.items.is_empty() && f.next.is_some();
                if (stuck || f.h > floor - y) && y > area.y {
                    let mut p = pages.last().map(|p| Draft { sec: p.sec, num: p.num + 1, layers: Layers::default(), heads: p.heads, feet: p.feet, place: p.place, hide: 0, area, paras: p.paras, first: false, last: true }).unwrap();
                    pages.last_mut().unwrap().last = false;
                    p.area = area;
                    pages.push(p);
                    y = area.y;
                    cut = Some(c);
                    continue;
                }
                pages.last_mut().unwrap().layers.body.push(self.inner(&n, f.items.clone(), area.x, y, sec));
                y += f.h + s.gap_between as i32;
                cut = f.next;
            }
        }
    }
    /// The items of a note under the way to its paragraph.
    fn inner(&self, n: &NoteAt, items: Rc<Vec<Item>>, x: i32, y: i32, sec: usize) -> Item {
        let mut it = Item::Group { items, x: 0, y: 0, step: Some((n.para, n.ctrl, 0)) };
        for s in n.steps.iter().rev() {
            it = Item::Group { items: Rc::new(vec![it]), x: 0, y: 0, step: Some(*s) };
        }
        if sec != self.sec {
            // From another section: the step marks it.
            it = Item::Group { items: Rc::new(vec![it]), x: 0, y: 0, step: Some((u32::MAX, u32::MAX, sec as u32)) };
        }
        Item::Group { items: Rc::new(vec![it]), x, y, step: None }
    }

    fn draw_notes(&self, room: &mut Room, x: i32, w: i32, floor: i32, out: &mut Layers) {
        if room.notes.is_empty() {
            return;
        }
        let s = &self.doc.sections[self.sec].def.footnote;
        let mut y = floor - room.note_h + s.gap_above as i32;
        if s.line.kind > 0 {
            let len = if s.line_len < 0 { w / 3 } else { s.line_len.min(w) };
            out.body.push(Item::Rule { x0: x, y0: y, x1: x + len, y1: y, line: s.line });
        }
        y += s.gap_below as i32;
        for n in &room.notes {
            let f = self.note_flow(n, room.note_w);
            out.body.push(self.inner(n, f.items.clone(), x, y, self.sec));
            y += f.h + s.gap_between as i32;
        }
    }

    // --- Around the body --------------------------------------------------------------------------------------------

    fn finish(&mut self, mut d: Draft, index: usize, total: usize) -> Page {
        let doc = self.doc;
        self.sec = d.sec;
        let sec = &doc.sections[d.sec];
        let def = &sec.def;
        self.tab = def.tab.max(200);
        self.page = (d.num, total as u32);
        let (w, h) = def.page.size();
        let g = &def.page;
        let odd = d.num % 2 == 1;
        let mut back = Layers::default();
        // The border and the background of the page.
        let no_border = d.hide & 8 != 0 || d.first && def.attr & 8 != 0 || !d.first && def.attr & 0x100 != 0;
        let no_fill = d.hide & 16 != 0 || d.first && def.attr & 16 != 0 || !d.first && def.attr & 0x200 != 0;
        let b = &def.borders[0];
        if doc.info.border(b.border).is_some() {
            let gap = b.gap.map(|v| v as i32);
            let r = if b.attr & 1 == 0 {
                Rect { x: gap[0], y: gap[2], w: w - gap[0] - gap[1], h: h - gap[2] - gap[3] }
            } else {
                let mut a = d.area;
                if b.attr & 2 != 0 {
                    a.h += a.y - g.top;
                    a.y = g.top;
                }
                if b.attr & 4 != 0 {
                    a.h = h - g.bottom - a.y;
                }
                Rect { x: a.x - gap[0], y: a.y - gap[2], w: a.w + gap[0] + gap[1], h: a.h + gap[2] + gap[3] }
            };
            let f = match b.attr >> 3 & 3 { 0 => Rect { x: 0, y: 0, w, h }, 1 => d.area, _ => r };
            if !no_fill {
                back.body.push(Item::Frame { border: b.border, x: f.x, y: f.y, w: f.w, h: f.h, fill: true, lines: false });
            }
            if !no_border {
                back.body.push(Item::Frame { border: b.border, x: r.x, y: r.y, w: r.w, h: r.h, fill: false, lines: true });
            }
        }
        let mut layers = Layers::default();
        // Master pages.
        if d.hide & 4 == 0 && !(d.first && def.attr & 4 != 0) {
            let on = |m: &Master| match m.apply { 0 => true, 1 => !odd, 2 => odd, 3 => d.last, _ => m.page as u32 == d.num };
            // That of a single page takes the place of the one of the last page, and this that of the others.
            let rank = |m: &Master| m.apply.max(2);
            let top = def.masters.iter().filter(|m| on(m) && !m.over).map(rank).max().unwrap_or(0);
            for (i, m) in def.masters.iter().enumerate() {
                if on(m) && (m.over || rank(m) == top) {
                    let mut f = self.band(&m.paras, Rect { x: d.area.x, y: d.area.y, w: if m.w > 0 { m.w } else { d.area.w }, h: d.area.h }, d.area);
                    // Text of a master page is found below its own mark.
                    f = vec![Item::Group { items: Rc::new(f), x: 0, y: 0, step: Some((u32::MAX - 1, i as u32, 0)) }];
                    back.body.extend(f);
                }
            }
        }
        let bands = [(d.heads[odd as usize], 1, 1, Rect { x: d.area.x, y: g.top, w: d.area.w, h: g.header }), (d.feet[odd as usize], 2, 2, Rect { x: d.area.x, y: h - g.bottom - g.footer, w: d.area.w, h: g.footer })];
        for (at, hide, skip, r) in bands {
            let Some((p, n)) = at else { continue };
            if d.hide & hide != 0 || d.first && def.attr & skip != 0 {
                continue;
            }
            if let Some(Ctrl::Header { paras, foot, .. }) = sec.paras[p].ctrls.get(n as usize) {
                let mut items = self.band(paras, r, d.area);
                if *foot {
                    // A footer stands on the lower edge only when it is higher than its band.
                }
                items = vec![Item::Group { items: Rc::new(items), x: 0, y: 0, step: Some((p as u32, n, 0)) }];
                layers.body.extend(items);
            }
        }
        if let Some((fmt, pos, before, after, dash)) = d.place.filter(|p| p.1 > 0 && d.hide & 32 == 0 && !(d.first && def.attr & 32 != 0)) {
            let c = |v: u16| char::from_u32(v as u32).filter(|c| *c >= ' ').map(String::from).unwrap_or_default();
            let mut s = format!("{}{}{}", c(before), number(d.num, fmt as u32), c(after));
            if dash as u32 >= 32 {
                s = format!("{} {s} {}", c(dash), c(dash));
            }
            let up = matches!(pos, 1..=3 | 7 | 9);
            let side = match pos { 1 | 4 => 0, 2 | 5 => 1, 3 | 6 => 2, 7 | 8 => if odd { 2 } else { 0 }, _ => if odd { 0 } else { 2 } };
            // The base line: at the lower end of the footer, or below it when the footer has no room.
            let y = if up { g.top + 850 } else if g.footer < 1000 { h - g.bottom + 1833 } else { h - g.bottom - 300 };
            let x = match side { 0 => d.area.x, 1 => d.area.x + d.area.w / 2, _ => d.area.x + d.area.w };
            let style = doc.info.styles.iter().find(|s| s.name == "쪽 번호" || s.name_en == "Page Number").map_or(0, |s| s.cs as u32);
            layers.body.push(Item::Text { s, cs: style, x, y, align: side });
        }
        let mut items = back.flat();
        items.extend(layers.flat());
        if !d.layers.is_empty() {
            items.extend(std::mem::take(&mut d.layers).flat());
        }
        let _ = index;
        Page { sec: d.sec, num: d.num, w, h, items: Rc::new(items), area: [d.area.x, d.area.y, d.area.w, d.area.h], paras: d.paras }
    }
    fn band(&self, paras: &[Arc<Para>], r: Rect, page: Rect) -> Vec<Item> {
        let g = self.doc.sections[self.sec].def.page.size();
        let mut room = Room { x: r.x, w: r.w, top: r.y, bottom: FAR, excl: vec![], wide: vec![], paper: Rect { x: 0, y: 0, w: g.0, h: g.1 }, page, body: false, note_h: 0, notes: vec![], note_w: 0 };
        let mut out = Layers::default();
        self.run(paras, Cut::default(), &mut room, &mut out);
        out.flat()
    }
}

/// Places of the columns: x and width.
fn columns(c: &ColumnDef, area: Rect, num: u32) -> Vec<(i32, i32)> {
    let n = c.count().max(1) as i32;
    let mut v = vec![];
    if c.same() == 1 || c.widths.len() < n as usize {
        let gap = c.gap as i32;
        let w = (area.w - gap * (n - 1)) / n;
        v.extend((0..n).map(|i| (area.x + i * (w + gap), w)));
    } else {
        let sum: i64 = c.widths.iter().map(|x| x.0 as i64 + x.1 as i64).sum::<i64>().max(1);
        // Widths in the file are shares of the line, or units in older ones.
        let k = |x: u16| (x as i64 * area.w as i64 / sum) as i32;
        let mut x = area.x;
        for (w, g) in &c.widths {
            v.push((x, k(*w)));
            x += k(*w) + k(*g);
        }
    }
    if c.dir() == 1 || c.dir() == 2 && num % 2 == 0 {
        v.reverse();
    }
    v
}

pub fn mul(a: &[f64; 6], b: &[f64; 6]) -> [f64; 6] {
    [
        a[0] * b[0] + a[1] * b[3], a[0] * b[1] + a[1] * b[4], a[0] * b[2] + a[1] * b[5] + a[2],
        a[3] * b[0] + a[4] * b[3], a[3] * b[1] + a[4] * b[4], a[3] * b[2] + a[4] * b[5] + a[5],
    ]
}
/// The matrix of a part of a group, from its own drawing size into the group.
pub fn matrix_of(c: &Comp) -> [f64; 6] {
    let mut m = IDENTITY;
    for (s, r) in &c.mats {
        m = mul(&mul(r, s), &m);
    }
    if c.trans == [0.0; 6] { m } else { mul(&c.trans, &m) }
}
/// The matrix of an object on the page: its box (as turned) lies at (x, y).
pub fn place_matrix(c: &Comp, x: i32, y: i32, w: i32, h: i32) -> [f64; 6] {
    let (sx, sy) = (c.w as f64 / c.ow.max(1) as f64, c.h as f64 / c.oh.max(1) as f64);
    let (cw, ch) = (c.w as f64, c.h as f64);
    let mut m = [sx, 0.0, 0.0, 0.0, sy, 0.0];
    if c.flip & 1 == 1 {
        m = mul(&[-1.0, 0.0, cw, 0.0, 1.0, 0.0], &m);
    }
    if c.flip & 2 == 2 {
        m = mul(&[1.0, 0.0, 0.0, 0.0, -1.0, ch], &m);
    }
    let a = (c.angle as f64).to_radians();
    let (s, k) = a.sin_cos();
    m = mul(&[k, -s, 0.0, s, k, 0.0], &mul(&[1.0, 0.0, -cw / 2.0, 0.0, 1.0, -ch / 2.0], &m));
    // The box around the turned object is as large as the object says; its centre is the centre of the place.
    let _ = (w, h);
    let (bw, bh) = if c.angle == 0 { (cw, ch) } else { ((cw * k).abs() + (ch * s).abs(), (cw * s).abs() + (ch * k).abs()) };
    mul(&[1.0, 0.0, x as f64 + bw / 2.0, 0.0, 1.0, y as f64 + bh / 2.0], &m)
}

/// The lines of every paragraph as files store them: places are measured from the top of the text area or of the cell.
pub fn segs(doc: &Document) -> crate::hwp::Segs {
    fn go(items: &[Item], x: i32, y: i32, first: &mut bool, out: &mut HashMap<u64, Vec<[i32; 9]>>) {
        for i in items {
            match i {
                Item::Row { lay, row, y: ry, .. } => {
                    let Some(r) = lay.rows.get(*row as usize) else { continue };
                    let flags = 0x60000 | if std::mem::take(first) { 3 } else { 0 };
                    out.entry(lay.para.rev).or_default().push([r.from as i32, ry + y, r.h, r.th, r.base, r.gap, r.x, r.w, flags]);
                }
                Item::Group { items, x: gx, y: gy, step } => if step.is_some() { go(items, 0, 0, &mut false, out) } else { go(items, x + gx, y + gy, first, out) },
                Item::Turn { items, .. } => go(items, 0, 0, &mut false, out),
                _ => {}
            }
        }
    }
    let l = layout(doc, &Default::default(), 0);
    let mut out = HashMap::new();
    for p in &l.pages { go(&p.items, 0, -p.area[1], &mut true, &mut out) }
    for v in out.values_mut() {
        // Repeated title rows show a paragraph more than once.
        v.sort_by_key(|s| s[0]);
        v.dedup_by_key(|s| s[0]);
    }
    for (k, v) in doc.lines.iter() { out.insert(*k, v.clone()); }
    out
}
