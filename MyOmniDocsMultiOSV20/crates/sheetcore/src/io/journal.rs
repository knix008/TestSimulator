//! The change history as other formats keep it: a journal, every entry in the coordinates of its moment. What was
//! rejected is there as the change and its way back; what was accepted says so.

use crate::changes::{follow, Change, Changes};
use crate::model::Doc;
use std::collections::{BTreeMap, HashMap, HashSet};

/// One entry to write.
pub(super) struct Step {
    /// Which change it is.
    pub at: usize,
    /// The way back from it.
    pub back: bool,
    /// The change as it was then.
    pub x: Change,
    /// Its sheet, from 1 (0: the book).
    pub sheet: usize,
}

/// Changes as they were at their moment: later rows and columns are taken back.
fn as_then(list: &[Change]) -> Vec<Change> {
    let mut l = list.to_vec();
    for j in (0..l.len()).rev() {
        let Some((at, n)) = l[j].lines().filter(|_| l[j].state != "rejected") else { continue };
        let (rows, id, sheet) = (l[j].rows(), l[j].id, l[j].sheet.clone());
        l[..j].iter_mut().filter(|x| x.sheet == sheet).for_each(|x| x.shift(rows, at, -n, id));
    }
    l
}

/// The changes as entries. Those of sheets that are gone are left out.
pub(super) fn steps(doc: &Doc, all: &Changes) -> Vec<Step> {
    let list = as_then(&all.list);
    // A sheet of a name that was deleted is another one.
    let mut since: BTreeMap<&str, usize> = BTreeMap::new();
    for (i, x) in list.iter().enumerate().filter(|(_, x)| x.kind == "deleteSheet" && x.state != "rejected") {
        since.insert(&x.sheet, i + 1);
    }
    // In which order: what came into inserted lines that were taken back stands before they go.
    let place: HashMap<u32, usize> = list.iter().enumerate().map(|(i, x)| (x.id, i)).collect();
    let mut inside: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, x) in list.iter().enumerate() {
        if let Some(j) = x.gone.and_then(|g| place.get(&g.0)).filter(|j| **j < i && list[**j].kind.starts_with("insert") && list[**j].state == "rejected") {
            inside.entry(*j).or_default().push(i);
        }
    }
    let nested: HashSet<usize> = inside.values().flatten().copied().collect();
    let mut out: Vec<(usize, bool, Change)> = Vec::new();
    for (i, x) in list.iter().enumerate().filter(|(i, _)| !nested.contains(i)) {
        out.push((i, false, x.clone()));
        for k in inside.get(&i).into_iter().flatten() {
            let mut y = list[*k].clone();
            let line = x.lines().map_or(0, |l| l.0) + y.gone.map_or(0, |g| g.1);
            *(if x.rows() { &mut y.r } else { &mut y.c }) = line;
            out.push((*k, false, y.clone()));
            if y.state == "rejected" {
                out.push((*k, true, y));
            }
        }
        if x.state == "rejected" {
            out.push((i, true, x.clone()));
        }
    }
    out.into_iter()
        .filter_map(|(at, back, x)| {
            let sheet = doc.sheet_index(&x.sheet).filter(|_| since.get(x.sheet.as_str()).is_none_or(|s| at >= *s)).map(|i| i + 1).or((x.kind == "name").then_some(0))?;
            Some(Step { at, back, x, sheet })
        })
        .collect()
}

/// Entries of one author and moment, or of longer stretches when there would be more than `most` of them: the author,
/// the time, how many entries. `list`: author and time of each entry.
pub(super) fn groups(list: &[(&str, f64)], most: usize) -> Vec<(String, f64, usize)> {
    let mut out: Vec<(String, f64, usize)> = Vec::new();
    for span in [1000.0, 60_000.0, 3_600_000.0, f64::INFINITY] {
        out.clear();
        let mut last = ("", f64::NAN);
        for (author, time) in list {
            let now = (*author, if span.is_infinite() { 0.0 } else { (time / span).floor() });
            match out.last_mut().filter(|_| now == last) {
                Some(g) => g.2 += 1,
                None => out.push((author.to_string(), *time, 1)),
            }
            last = now;
        }
        if out.len() <= most {
            break;
        }
    }
    out
}

/// Sixteen bytes that stand for what was written so far.
pub(super) fn guid(text: impl Iterator<Item = u8>) -> [u8; 16] {
    let h = text.fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    let l = h.rotate_left(23).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    let mut g = [0; 16];
    g[..8].copy_from_slice(&h.to_le_bytes());
    g[8..].copy_from_slice(&l.to_le_bytes());
    (g[7], g[8]) = (g[7] & 0x0F | 0x40, g[8] & 0x3F | 0x80);
    g
}

/// The entries of a journal become recorded changes.
#[derive(Default)]
pub(super) struct Reading {
    pub book: Changes,
}

impl Reading {
    /// Adds an entry; `back`: it took an earlier one back, and the two are one, rejected. Gives its id.
    pub fn add(&mut self, mut c: Change, back: bool) -> Option<u32> {
        if back {
            if let Some(at) = self.book.list.iter().rposition(|x| reverses(&c, x)) {
                let x = self.book.list[at].clone();
                if let Some((line, n)) = c.lines() {
                    follow(&mut self.book.list, &x, line, n);
                }
                self.book.list[at].state = "rejected".into();
                return None;
            }
        }
        self.book.next += 1;
        c.id = self.book.next;
        if let Some((line, n)) = c.lines() {
            self.book.list.iter_mut().filter(|x| x.sheet == c.sheet).for_each(|x| x.shift(c.rows(), line, n, c.id));
        }
        self.book.list.push(c);
        Some(self.book.next)
    }

    pub fn accept(&mut self, id: u32) {
        if let Some(x) = self.book.list.iter_mut().find(|x| x.id == id && x.state.is_empty()) {
            x.state = "accepted".into();
        }
    }

    pub fn done(mut self) -> Option<Changes> {
        let extra = self.book.list.len().saturating_sub(crate::changes::MOST);
        self.book.list.drain(..extra);
        (self.book.on || !self.book.list.is_empty()).then_some(self.book)
    }
}

/// Whether `back` is the way back from `x`.
fn reverses(back: &Change, x: &Change) -> bool {
    if !x.state.is_empty() || x.gone.is_some() || x.sheet != back.sheet {
        return false;
    }
    match (x.kind.as_str(), back.kind.as_str()) {
        ("cell", "cell") => (x.r, x.c, &x.old, &x.new) == (back.r, back.c, &back.new, &back.old),
        ("insertRows", "deleteRows") | ("deleteRows", "insertRows") => x.r == back.r,
        ("insertCols", "deleteCols") | ("deleteCols", "insertCols") => x.c == back.c,
        ("renameSheet", "renameSheet") => (&x.old, &x.new) == (&back.new, &back.old),
        ("moveCells", "moveCells") => (&x.old, &x.new) == (&back.new, &back.old),
        ("name", "name") => (&x.name, &x.old, &x.new) == (&back.name, &back.new, &back.old),
        _ => false,
    }
}

/// The name of a sheet as a journal says it, without the name of the book before it.
pub(super) fn sheet_name(text: &str) -> String {
    text.rsplit(']').next().unwrap_or(text).to_string()
}

/// What is the same in two histories although they number and round otherwise.
pub(super) fn plain(c: &Changes, shift: f64) -> Vec<Change> {
    let new: HashMap<u32, u32> = c.list.iter().enumerate().map(|(i, x)| (x.id, i as u32 + 1)).collect();
    let to = |id: u32| new.get(&id).copied().unwrap_or(0);
    c.list
        .iter()
        .cloned()
        .map(|mut x| {
            x.id = to(x.id);
            x.time = if x.time == 0.0 { 0.0 } else { ((x.time + shift) / 1000.0).floor() };
            x.gone = x.gone.map(|(id, n)| (to(id), n));
            x.cut.iter_mut().for_each(|c| c.0 = to(c.0));
            x.lost.iter_mut().for_each(|c| c.0 = to(c.0));
            x.cells.sort();
            x
        })
        .collect()
}
