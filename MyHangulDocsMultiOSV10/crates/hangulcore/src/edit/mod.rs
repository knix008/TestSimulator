//! Every change to a document: the editor with its selection and undo.
use crate::layout::{Cache, Layout, Step};
use crate::model::*;
use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;

pub mod find;
pub mod format;
pub mod insert;
pub mod list;
pub mod object;
pub mod pos;
pub mod review;
pub mod table;
pub mod text;
pub mod view;
pub use pos::*;

pub type Res = Result<Value, String>;

/// An object: the list it is in, its paragraph and its number there.
#[derive(Clone, Debug, PartialEq)]
pub struct Obj {
    pub sec: usize,
    pub steps: Vec<Step>,
    pub para: usize,
    pub ctrl: usize,
}
impl Obj {
    pub fn json(&self) -> Value {
        Pos::new(self.sec, &self.steps, self.para, self.ctrl).json()
    }
    pub fn from(v: &Value) -> Option<Obj> {
        Pos::from(v).map(|p| Obj { sec: p.sec, steps: p.steps, para: p.para, ctrl: p.off })
    }
}
/// A block of cells.
#[derive(Clone, Debug, PartialEq)]
pub struct Cells {
    pub sec: usize,
    pub steps: Vec<Step>,
    pub para: usize,
    pub ctrl: usize,
    pub list: Vec<usize>,
    /// First and last row, first and last column.
    pub area: [u16; 4],
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sel {
    pub anchor: Pos,
    pub head: Pos,
    /// The caret stands at the end of a row, not at the start of the next.
    pub eol: bool,
    pub cells: Option<Cells>,
    pub objs: Vec<Obj>,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Range {
    pub sec: usize,
    pub steps: Vec<Step>,
    pub a: (usize, usize),
    pub b: (usize, usize),
}
struct Undo {
    doc: Document,
    sel: Sel,
    label: String,
}
/// What has been cut or copied.
#[derive(Clone, Default)]
pub struct Clip {
    pub paras: Vec<Para>,
    /// The document it comes from: its looks and pictures.
    pub doc: Document,
    pub text: String,
    /// A block of cells rather than text.
    pub cells: Option<Table>,
    /// Ends in the middle of a paragraph.
    pub open: bool,
}

pub struct Editor {
    pub doc: Document,
    pub sel: Sel,
    pub cache: RefCell<Cache>,
    pub lay: Option<Layout>,
    pub total: u32,
    pub view_page: usize,
    /// The look of what is typed next.
    pub pending: Option<u32>,
    undo: Vec<Undo>,
    redo: Vec<Undo>,
    dirty: bool,
    /// Goes up with every change.
    pub version: u64,
    pub saved: u64,
    pub clip: Option<Clip>,
    goal: Option<f64>,
    kept_goal: Option<f64>,
    /// Letters of an input method that are not settled yet.
    compose: usize,
    last: (String, Pos),
    pub record: Option<Vec<Value>>,
    /// Changes are recorded in the document.
    pub track: bool,
    pub author: String,
    /// Seconds since 1970, told by the program around the engine.
    pub now: i64,
    /// The time zone, in minutes east.
    pub zone: i64,
    pub form_mode: bool,
    pub read_only: bool,
    pub copied: Option<(CharShape, ParaShape, u8)>,
}

// --- Arguments ------------------------------------------------------------------------------------------------------

pub trait Args {
    fn s(&self, k: &str) -> &str;
    fn n(&self, k: &str) -> Option<f64>;
    fn i(&self, k: &str) -> Option<i64>;
    fn b(&self, k: &str) -> Option<bool>;
    /// Millimetres to units.
    fn mm(&self, k: &str) -> Option<i32>;
    /// Points to units.
    fn pt(&self, k: &str) -> Option<i32>;
    fn color(&self, k: &str) -> Option<u32>;
}
impl Args for Value {
    fn s(&self, k: &str) -> &str {
        self.get(k).and_then(|v| v.as_str()).unwrap_or("")
    }
    fn n(&self, k: &str) -> Option<f64> {
        let v = self.get(k)?;
        v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()).filter(|n| n.is_finite())
    }
    fn i(&self, k: &str) -> Option<i64> {
        self.n(k).map(|n| n.round() as i64)
    }
    fn b(&self, k: &str) -> Option<bool> {
        let v = self.get(k)?;
        v.as_bool().or_else(|| v.as_f64().map(|n| n != 0.0))
    }
    fn mm(&self, k: &str) -> Option<i32> {
        self.n(k).map(|n| (n * MM).round() as i32)
    }
    fn pt(&self, k: &str) -> Option<i32> {
        self.n(k).map(|n| (n * 100.0).round() as i32)
    }
    fn color(&self, k: &str) -> Option<u32> {
        match self.get(k)? {
            Value::Null => Some(NO_COLOR),
            Value::String(s) if s.is_empty() || s == "none" => Some(NO_COLOR),
            Value::String(s) => color_from(s),
            _ => None,
        }
    }
}
pub fn to_mm(v: i32) -> f64 {
    (v as f64 / MM * 100.0).round() / 100.0
}
pub fn to_pt(v: i32) -> f64 {
    v as f64 / 100.0
}
pub fn color_json(c: u32) -> Value {
    if c == NO_COLOR { Value::Null } else { json!(color_hex(c)) }
}
pub fn ok() -> Res {
    Ok(Value::Null)
}
pub fn fail<T>(s: &str) -> Result<T, String> {
    Err(s.into())
}

impl Default for Editor {
    fn default() -> Self {
        Editor::new(Document::blank())
    }
}

impl Editor {
    pub fn new(doc: Document) -> Editor {
        Editor {
            doc, sel: Sel::default(), cache: Default::default(), lay: None, total: 1, view_page: 0, pending: None, undo: vec![], redo: vec![], dirty: false,
            version: 1, saved: 1, clip: None, goal: None, kept_goal: None, compose: 0, last: Default::default(), record: None, track: false, author: String::new(), now: 0, zone: 540,
            form_mode: false, read_only: false, copied: None,
        }
    }
    /// The document has changed: pages are made anew and undo keeps what was before.
    pub fn touch(&mut self) {
        self.dirty = true;
        self.lay = None;
    }
    /// Looks have changed in place: nothing that was measured holds.
    pub fn touch_all(&mut self) {
        self.cache = Default::default();
        self.doc.lines = Default::default();
        self.touch();
    }
    /// Runs a change as one step of undo; when it fails the document is as before.
    pub fn step(&mut self, label: &str, f: impl FnOnce(&mut Editor) -> Res) -> Res {
        let before = (self.doc.clone(), self.sel.clone());
        let was = std::mem::replace(&mut self.dirty, false);
        self.kept_goal = self.goal.take();
        let r = f(self);
        if r.is_err() {
            if self.dirty {
                self.doc = before.0;
                self.sel = before.1;
                self.lay = None;
            }
            self.dirty = was;
            return r;
        }
        if self.dirty {
            let typing = matches!(label, "insert_text" | "backspace" | "delete" | "compose");
            let joined = typing && self.last.0 == label && self.last.1 == before.1.head && !self.undo.is_empty();
            if !joined {
                self.undo.push(Undo { doc: before.0, sel: before.1, label: label.into() });
                if self.undo.len() > 500 {
                    self.undo.remove(0);
                }
            }
            self.redo.clear();
            self.version += 1;
            self.sel.anchor = self.doc.clamp(&self.sel.anchor);
            self.sel.head = self.doc.clamp(&self.sel.head);
            self.last = (label.into(), self.sel.head.clone());
        } else {
            self.last.0.clear();
        }
        self.dirty = was;
        r
    }
    pub fn undo(&mut self) -> Res {
        let Some(u) = self.undo.pop() else { return fail("nothing to undo") };
        let now = Undo { doc: std::mem::replace(&mut self.doc, u.doc), sel: std::mem::replace(&mut self.sel, u.sel), label: u.label };
        self.redo.push(now);
        self.after_jump()
    }
    pub fn redo(&mut self) -> Res {
        let Some(u) = self.redo.pop() else { return fail("nothing to redo") };
        let now = Undo { doc: std::mem::replace(&mut self.doc, u.doc), sel: std::mem::replace(&mut self.sel, u.sel), label: u.label };
        self.undo.push(now);
        self.after_jump()
    }
    fn after_jump(&mut self) -> Res {
        self.lay = None;
        self.cache = Default::default();
        self.version += 1;
        self.last.0.clear();
        self.pending = None;
        self.compose = 0;
        ok()
    }
    pub fn can_undo(&self) -> (Option<&str>, Option<&str>) {
        (self.undo.last().map(|u| u.label.as_str()), self.redo.last().map(|u| u.label.as_str()))
    }
    /// The names of the steps that can be done again, the next one first.
    pub fn redo_list(&self) -> Vec<&str> {
        self.redo.iter().map(|u| u.label.as_str()).collect()
    }
    pub fn undo_list(&self) -> Vec<&str> {
        self.undo.iter().map(|u| u.label.as_str()).collect()
    }

    // --- Selection ------------------------------------------------------------------------------------------------

    pub fn caret_to(&mut self, p: Pos) {
        let p = self.doc.clamp(&p);
        self.sel = Sel { anchor: p.clone(), head: p, ..Default::default() };
        self.pending = None;
    }
    pub fn select(&mut self, a: Pos, b: Pos) {
        let (a, b) = (self.doc.clamp(&a), self.doc.clamp(&b));
        self.sel = Sel { cells: self.cells_between(&a, &b), anchor: a, head: b, ..Default::default() };
        self.pending = None;
    }
    pub fn has_range(&self) -> bool {
        self.sel.cells.is_some() || self.sel.anchor != self.sel.head
    }
    /// Two places in different cells of a table select cells.
    fn cells_between(&self, a: &Pos, b: &Pos) -> Option<Cells> {
        if a.sec != b.sec {
            return None;
        }
        let n = a.steps.iter().zip(&b.steps).take_while(|(x, y)| x == y).count();
        let (x, y) = (a.steps.get(n)?, b.steps.get(n)?);
        if (x.0, x.1) != (y.0, y.1) {
            return None;
        }
        self.cell_block(a.sec, &a.steps[..n], x.0 as usize, x.1 as usize, x.2 as usize, y.2 as usize)
    }
    /// The block that two cells span, grown until no cell is cut.
    pub fn cell_block(&self, sec: usize, steps: &[Step], para: usize, ctrl: usize, a: usize, b: usize) -> Option<Cells> {
        let Some(Ctrl::Table(t)) = self.doc.ctrl(sec, steps, para, ctrl) else { return None };
        let (p, q) = (t.cells.get(a)?, t.cells.get(b)?);
        let mut r = [p.row.min(q.row), (p.row + p.rs).max(q.row + q.rs) - 1, p.col.min(q.col), (p.col + p.cs).max(q.col + q.cs) - 1];
        loop {
            let mut n = r;
            for c in &t.cells {
                if c.row <= r[1] && c.row + c.rs > r[0] && c.col <= r[3] && c.col + c.cs > r[2] {
                    n = [n[0].min(c.row), n[1].max(c.row + c.rs - 1), n[2].min(c.col), n[3].max(c.col + c.cs - 1)];
                }
            }
            if n == r {
                break;
            }
            r = n;
        }
        let list = t.cells.iter().enumerate().filter(|(_, c)| c.row >= r[0] && c.row <= r[1] && c.col >= r[2] && c.col <= r[3]).map(|(i, _)| i).collect();
        Some(Cells { sec, steps: steps.to_vec(), para, ctrl, list, area: r })
    }
    /// The selected stretch of one list, in order; places in inner lists count as their object.
    pub fn span(&self) -> Range {
        let (a, b) = (&self.sel.anchor, &self.sel.head);
        let n = if a.sec == b.sec { a.steps.iter().zip(&b.steps).take_while(|(x, y)| x == y).count() } else { 0 };
        let lift = |p: &Pos| -> (usize, usize, bool) {
            match p.steps.get(n) {
                None => (p.para, p.off, false),
                Some(s) => {
                    let at = self.doc.list(p.sec, &p.steps[..n]).and_then(|l| l.get(s.0 as usize)).map_or(0, |q| q.ctrl_pos(s.1 as usize));
                    (s.0 as usize, at, true)
                }
            }
        };
        let (mut x, mut y) = (lift(a), lift(b));
        if (x.0, x.1) > (y.0, y.1) {
            std::mem::swap(&mut x, &mut y);
        }
        Range { sec: a.sec, steps: a.steps[..n].to_vec(), a: (x.0, x.1), b: (y.0, y.1 + y.2 as usize) }
    }
    /// All selected stretches: one for text, one for each cell; nothing when only the caret stands there.
    pub fn ranges(&self) -> Vec<Range> {
        if let Some(c) = &self.sel.cells {
            return c.list.iter().filter_map(|n| {
                let mut steps = c.steps.clone();
                steps.push((c.para as u32, c.ctrl as u32, *n as u32));
                self.whole(c.sec, steps)
            }).collect();
        }
        if self.sel.anchor == self.sel.head || !self.sel.objs.is_empty() {
            return vec![];
        }
        if self.sel.anchor.sec != self.sel.head.sec {
            // Over several sections.
            let (a, b) = if self.sel.anchor.sec < self.sel.head.sec { (&self.sel.anchor, &self.sel.head) } else { (&self.sel.head, &self.sel.anchor) };
            let top = |p: &Pos| p.steps.first().map_or((p.para, p.off), |s| (s.0 as usize, 0));
            return (a.sec..=b.sec).filter_map(|s| {
                let mut r = self.whole(s, vec![])?;
                if s == a.sec { r.a = top(a) }
                if s == b.sec { r.b = top(b) }
                Some(r)
            }).collect();
        }
        vec![self.span()]
    }
    pub fn whole(&self, sec: usize, steps: Vec<Step>) -> Option<Range> {
        let l = self.doc.list(sec, &steps)?;
        let last = l.len().checked_sub(1)?;
        Some(Range { sec, b: (last, l[last].len()), steps, a: (0, 0) })
    }
    /// The stretches paragraph changes go to: the caret's paragraph when nothing is selected.
    pub fn para_ranges(&self) -> Vec<Range> {
        let v = self.ranges();
        if !v.is_empty() {
            return v;
        }
        if !self.sel.objs.is_empty() {
            return self.sel.objs.iter().map(|o| Range { sec: o.sec, steps: o.steps.clone(), a: (o.para, 0), b: (o.para, 0) }).collect();
        }
        let h = &self.sel.head;
        vec![Range { sec: h.sec, steps: h.steps.clone(), a: h.place(), b: h.place() }]
    }
    /// The table around the caret or the selected table: its list, paragraph, control and the caret's cell.
    pub fn table_here(&self) -> Option<(Obj, usize)> {
        if let Some(c) = &self.sel.cells {
            return Some((Obj { sec: c.sec, steps: c.steps.clone(), para: c.para, ctrl: c.ctrl }, *c.list.first()?));
        }
        if let Some(o) = self.sel.objs.first() {
            return matches!(self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl), Some(Ctrl::Table(_))).then(|| (o.clone(), 0));
        }
        let h = &self.sel.head;
        for n in (0..h.steps.len()).rev() {
            let s = h.steps[n];
            if s.0 < MEMO && s.2 as usize != CAPTION && matches!(self.doc.ctrl(h.sec, &h.steps[..n], s.0 as usize, s.1 as usize), Some(Ctrl::Table(_))) {
                return Some((Obj { sec: h.sec, steps: h.steps[..n].to_vec(), para: s.0 as usize, ctrl: s.1 as usize }, s.2 as usize));
            }
        }
        None
    }
    pub fn table(&self, o: &Obj) -> Result<&Table, String> {
        match self.doc.ctrl(o.sec, &o.steps, o.para, o.ctrl) {
            Some(Ctrl::Table(t)) => Ok(t),
            _ => fail("no table here"),
        }
    }
    pub fn table_mut(&mut self, o: &Obj) -> Result<&mut Table, String> {
        self.touch();
        match self.doc.ctrl_mut(o.sec, &o.steps, o.para, o.ctrl) {
            Some(Ctrl::Table(t)) => Ok(t),
            _ => fail("no table here"),
        }
    }

    // --- Moving ---------------------------------------------------------------------------------------------------

    /// The next place in reading order, into and out of tables and boxes.
    pub fn next_pos(&self, p: &Pos, back: bool) -> Option<Pos> {
        let list = self.doc.list(p.sec, &p.steps)?;
        let q = list.get(p.para)?;
        if !back {
            let mut i = p.off;
            while i < q.len() {
                match q.ctrl_at(i) {
                    Some(c) if silent(c) => i += 1,
                    Some(c @ Ctrl::Table(_)) => return Some(p.inner(p.para, q.ctrl_index(i), 0)).filter(|_| !c.lists().is_empty()),
                    Some(c) if c.common().is_some_and(|o| o.inline() == 0) => i += 1,
                    _ => return Some(p.at(p.para, i + 1)),
                }
            }
            if p.para + 1 < list.len() {
                return Some(p.at(p.para + 1, 0));
            }
        } else {
            let mut i = p.off;
            while i > 0 {
                i -= 1;
                match q.ctrl_at(i) {
                    Some(c) if silent(c) => {}
                    Some(c @ Ctrl::Table(_)) => {
                        let n = c.lists().into_iter().rfind(|n| *n != CAPTION)?;
                        let mut r = p.inner(p.para, q.ctrl_index(i), n);
                        r.para = usize::MAX;
                        return Some(self.doc.clamp(&r));
                    }
                    Some(c) if c.common().is_some_and(|o| o.inline() == 0) => {}
                    _ => return Some(p.at(p.para, i)),
                }
            }
            if p.para > 0 {
                return Some(p.at(p.para - 1, list[p.para - 1].len()));
            }
        }
        // Out of the list.
        let last = p.steps.last();
        match last {
            None => {
                let sec = if back { p.sec.checked_sub(1)? } else { p.sec + 1 };
                let s = self.doc.sections.get(sec)?;
                Some(if back { Pos::new(sec, &[], s.paras.len() - 1, s.paras.last()?.len()) } else { Pos::new(sec, &[], 0, 0) })
            }
            Some(s) if s.0 < MEMO => {
                let (o, c) = p.outer(&self.doc)?;
                match self.doc.ctrl(o.sec, &o.steps, o.para, c)? {
                    Ctrl::Table(t) if s.2 as usize != CAPTION => {
                        let n = s.2 as usize;
                        let to = if back { n.checked_sub(1) } else { Some(n + 1).filter(|n| *n < t.cells.len()) };
                        match to {
                            Some(n) => {
                                let mut r = o.inner(o.para, c, n);
                                if back { r.para = usize::MAX }
                                Some(self.doc.clamp(&r))
                            }
                            None => Some(o.at(o.para, o.off + !back as usize)),
                        }
                    }
                    Ctrl::Header { .. } => None,
                    _ => Some(o.at(o.para, o.off + !back as usize)),
                }
            }
            _ => None,
        }
    }
    fn next_word(&self, p: &Pos, back: bool) -> Pos {
        let kind = |c: char| if c.is_whitespace() { 0 } else if c == OBJ { 3 } else if c.is_alphanumeric() { 1 } else { 2 };
        let Some(q) = self.doc.para(p) else { return p.clone() };
        let at = |i: usize| kind(q.text[i].c);
        let mut i = p.off;
        if back {
            if i == 0 {
                return self.next_pos(p, true).unwrap_or_else(|| p.clone());
            }
            while i > 0 && at(i - 1) == 0 { i -= 1 }
            if i > 0 {
                let k = at(i - 1);
                while i > 0 && at(i - 1) == k { i -= 1 }
            }
        } else {
            if i >= q.len() {
                return self.next_pos(p, false).unwrap_or_else(|| p.clone());
            }
            let k = at(i);
            while i < q.len() && at(i) == k { i += 1 }
            while i < q.len() && at(i) == 0 { i += 1 }
        }
        p.at(p.para, i)
    }
    /// `unit`: char, word, line, page, home, end, para, cell, doc. `back` goes towards the start.
    pub fn motion(&mut self, unit: &str, back: bool, extend: bool) -> Res {
        self.sel.objs.clear();
        let h = self.sel.head.clone();
        let eol = self.sel.eol;
        let mut to = h.clone();
        let mut new_eol = false;
        let mut goal = None;
        match unit {
            "char" if self.has_range() && !extend => {
                let r = self.ranges();
                if let Some(r) = if back { r.first() } else { r.last() } {
                    let p = if back { r.a } else { r.b };
                    to = Pos::new(r.sec, &r.steps, p.0, p.1);
                }
            }
            "char" => {
                if let Some(p) = self.next_pos(&h, back) {
                    // A growing selection does not climb into tables beside it.
                    to = if extend && !p.same_list(&h) {
                        let q = self.doc.para(&h).cloned();
                        match q {
                            Some(q) if !back && h.off < q.len() => h.at(h.para, h.off + 1),
                            Some(_) if back && h.off > 0 => h.at(h.para, h.off - 1),
                            _ => p,
                        }
                    } else { p };
                }
            }
            "word" => to = self.next_word(&h, back),
            "home" | "end" | "line_edge" => {
                if let Some(r) = self.row_at(&h, eol) {
                    let w = &r.lay.rows[r.row];
                    if back || unit == "home" {
                        to.off = w.from;
                    } else {
                        to.off = w.to;
                        if w.to > w.from && r.lay.glyphs.get(w.to - 1).is_some_and(|g| g.c == LINE) {
                            to.off -= 1;
                        }
                        new_eol = w.to < r.lay.glyphs.len();
                    }
                }
            }
            "para" => {
                let n = self.doc.list(h.sec, &h.steps).map_or(1, |l| l.len());
                to = if back { if h.off > 0 { h.at(h.para, 0) } else { h.at(h.para.saturating_sub(1), 0) } } else if h.para + 1 < n { h.at(h.para + 1, 0) } else { h.at(h.para, usize::MAX) };
            }
            "cell" => {
                let Some((o, n)) = self.table_here() else { return fail("no table here") };
                let count = self.table(&o)?.cells.len();
                let n = if back { n.saturating_sub(1) } else { (n + 1).min(count - 1) };
                to = Pos::new(o.sec, &o.steps, 0, 0).inner(o.para, o.ctrl, n);
            }
            "doc" | "document" => {
                to = if back { Pos::default() } else { Pos::new(self.doc.sections.len() - 1, &[], usize::MAX, usize::MAX) };
            }
            "list" => to = h.at(if back { 0 } else { usize::MAX }, if back { 0 } else { usize::MAX }),
            "line" => (to, new_eol, goal) = self.vertical(&h, eol, back),
            "page" => {
                let Some((page, c)) = self.caret(&h, eol) else { return ok() };
                let n = self.layout().pages.len();
                let next = if back { page.checked_sub(1) } else { Some(page + 1).filter(|p| *p < n) };
                match next {
                    Some(p) => {
                        if let Some(hit) = self.hit(p, c[0], (c[1] + c[3]) / 2.0) {
                            to = hit.pos;
                        }
                        self.view_page = p;
                    }
                    None => to = if back { Pos::default() } else { Pos::new(self.doc.sections.len() - 1, &[], usize::MAX, usize::MAX) },
                }
            }
            _ => return fail("unknown unit"),
        }
        let to = self.doc.clamp(&to);
        if extend {
            let a = self.sel.anchor.clone();
            self.select(a, to);
        } else {
            self.caret_to(to);
        }
        self.sel.eol = new_eol;
        self.goal = goal;
        ok()
    }
    fn vertical(&mut self, h: &Pos, eol: bool, back: bool) -> (Pos, bool, Option<f64>) {
        let stay = (h.clone(), eol, None);
        let Some(r) = self.row_at(h, eol) else { return stay };
        let x = self.kept_goal.unwrap_or_else(|| r.lay.caret_x(r.row, h.off) as f64 + r.m[2]);
        let here = |r: &RowAtRef, x: f64| {
            let off = r.lay.unit_at(r.row, (x - r.m[2]) as f32);
            let w = &r.lay.rows[r.row];
            (off, off == w.to && w.to < r.lay.glyphs.len())
        };
        type RowAtRef = view::RowAt;
        // The next row of the paragraph.
        let next = if back { r.row.checked_sub(1) } else { Some(r.row + 1).filter(|n| *n < r.lay.rows.len()) };
        if let Some(n) = next {
            let w = self.rows_of(h).into_iter().find(|q| q.row == n);
            if let Some(q) = w {
                let (off, e) = here(&q, x);
                return (h.at(h.para, off), e, Some(x));
            }
        }
        // The next paragraph of the list; a table on the way is entered.
        let mut p = h.clone();
        loop {
            let len = self.doc.list(p.sec, &p.steps).map_or(0, |l| l.len());
            let next = if back { p.para.checked_sub(1) } else { Some(p.para + 1).filter(|n| *n < len) };
            if let Some(n) = next {
                p = p.at(n, 0);
                let q = self.doc.para(&p).unwrap().clone();
                if let Some((c, Ctrl::Table(t))) = q.ctrls.iter().enumerate().find(|(_, c)| matches!(c, Ctrl::Table(_))) {
                    if q.text.iter().all(|u| u.c == OBJ || u.c == ' ') {
                        let row = if back { t.rows.saturating_sub(1) } else { 0 };
                        let n = t.cells.iter().position(|c| c.row <= row && row < c.row + c.rs).unwrap_or(0);
                        let mut r = p.inner(p.para, c, n);
                        if back { r.para = usize::MAX }
                        p = self.doc.clamp(&r);
                    }
                }
                let rows = self.rows_of(&p);
                if let Some(q) = if back { rows.last() } else { rows.first() } {
                    let (off, e) = here(q, x);
                    return (p.at(p.para, off), e, Some(x));
                }
                return (p, false, Some(x));
            }
            // The cell above or below, or out of the table.
            let Some((o, c)) = p.outer(&self.doc) else {
                let sec = if back { p.sec.checked_sub(1) } else { Some(p.sec + 1).filter(|s| *s < self.doc.sections.len()) };
                let Some(sec) = sec.filter(|_| p.steps.is_empty()) else { return (h.at(h.para, if back { 0 } else { usize::MAX }), false, None) };
                let n = self.doc.sections[sec].paras.len() - 1;
                return (Pos::new(sec, &[], if back { n } else { 0 }, 0), false, Some(x));
            };
            let n = p.steps.last().unwrap().2 as usize;
            match self.doc.ctrl(o.sec, &o.steps, o.para, c) {
                Some(Ctrl::Table(t)) if n != CAPTION => {
                    let Some(cell) = t.cells.get(n) else { return stay };
                    let row = if back { cell.row.checked_sub(1) } else { Some(cell.row + cell.rs).filter(|r| *r < t.rows) };
                    if let Some(m) = row.and_then(|r| t.at(r, cell.col)) {
                        let mut r = o.inner(o.para, c, m);
                        if back { r.para = usize::MAX }
                        p = self.doc.clamp(&r);
                        let rows = self.rows_of(&p);
                        if let Some(q) = if back { rows.last() } else { rows.first() } {
                            let (off, e) = here(q, x);
                            return (p.at(p.para, off), e, Some(x));
                        }
                        return (p, false, Some(x));
                    }
                    p = o;
                    let len = self.doc.list(p.sec, &p.steps).map_or(0, |l| l.len());
                    if !back && p.para + 1 >= len {
                        return (p.at(p.para, p.off + 1), false, None);
                    }
                    if back && p.para == 0 {
                        return (p, false, None);
                    }
                }
                _ => return (h.at(h.para, if back { 0 } else { usize::MAX }), false, None),
            }
        }
    }
    pub fn select_word(&mut self) -> Res {
        let h = self.sel.head.clone();
        let q = self.doc.para(&h).ok_or("no text")?;
        let kind = |c: char| if c.is_whitespace() { 0 } else if c == OBJ { 3 } else if c.is_alphanumeric() { 1 } else { 2 };
        if q.is_empty() {
            return ok();
        }
        let i = h.off.min(q.len() - 1);
        let k = kind(q.text[i].c);
        let (mut a, mut b) = (i, i + 1);
        while a > 0 && kind(q.text[a - 1].c) == k { a -= 1 }
        while b < q.len() && kind(q.text[b].c) == k { b += 1 }
        self.select(h.at(h.para, a), h.at(h.para, b));
        ok()
    }
}
