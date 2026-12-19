//! Dependency index and incremental recalculation (with spilling and cycle detection).

use crate::addr::{Rect, MAX_COLS, MAX_ROWS};
use crate::eval::{eval_formula, Ctx, V, VOLATILE};
use crate::formula::Expr;
use crate::model::{Cell, Doc, Styles};
use crate::value::{ErrKind, Value};
use std::collections::{BTreeSet, HashMap, HashSet};

pub type Key = (usize, u32, u32);
/// (sheet, column) → (r1, r2, dependent).
type ColBuckets = HashMap<(usize, u32), Vec<(u32, u32, Key)>>;

#[derive(Debug, Default, Clone)]
pub struct DepIndex {
    /// Precedent cell → dependents (small ranges expanded).
    points: HashMap<Key, Vec<Key>>,
    /// (sheet, column) → (r1, r2, dependent) for medium ranges.
    cols: ColBuckets,
    /// Wide ranges per sheet.
    wide: HashMap<usize, Vec<(Rect, Key)>>,
    volatile: Vec<Key>,
    pub formulas: Vec<Key>,
    precedents: HashMap<Key, Vec<(usize, Rect)>>,
}

fn is_volatile(e: &Expr) -> bool {
    let mut v = false;
    e.walk(&mut |x| {
        if let Expr::Func(n, _) = x {
            if VOLATILE.contains(&n.as_str()) || crate::udf::is_volatile(n) {
                v = true;
            }
        }
    });
    v
}

/// Static precedents of a formula on sheet `home` (relative names count from A1).
pub fn precedents(doc: &Doc, home: usize, e: &Expr, depth: u32, out: &mut Vec<(usize, Rect)>) {
    precedents_at(doc, home, e, (0, 0), depth, out);
}

/// Whether a function wants to know of a reference only where it is.
fn asks_place(name: &str, args: &[Expr]) -> bool {
    match name {
        "ROW" | "ROWS" | "COLUMN" | "COLUMNS" => true,
        "CELL" => matches!(args.first(), Some(Expr::Str(s)) if ["filename", "address", "row", "col"].contains(&s.to_lowercase().as_str())),
        _ => false,
    }
}

/// Static precedents of the formula in cell `at` of sheet `home`.
pub fn precedents_at(doc: &Doc, home: usize, e: &Expr, at: (u32, u32), depth: u32, out: &mut Vec<(usize, Rect)>) {
    // Asking where a cell is does not read it: =ROW(A1) may stand in A1.
    let mut places: Vec<*const Expr> = Vec::new();
    e.walk(&mut |x| match x {
        Expr::Ref(_) if places.contains(&std::ptr::from_ref(x)) => {}
        Expr::Func(n, args) if asks_place(n, args) => places.extend(args.iter().map(std::ptr::from_ref)),
        Expr::Table(t) => {
            if let Some(b) = &t.bound {
                precedents_at(doc, home, &Expr::Ref(b.clone()), at, depth, out);
            }
        }
        Expr::Ref(r) | Expr::Spill(r) => {
            if r.invalid {
                return;
            }
            let b = r.b.unwrap_or(r.a);
            let (r1, r2) = match (r.a.row, b.row) {
                (Some(x), Some(y)) => (x.min(y), x.max(y)),
                _ => (0, MAX_ROWS - 1),
            };
            let (c1, c2) = match (r.a.col, b.col) {
                (Some(x), Some(y)) => (x.min(y), x.max(y)),
                _ => (0, MAX_COLS - 1),
            };
            let rect = Rect { r1, c1, r2, c2 };
            match &r.sheet {
                None => out.push((home, rect)),
                Some(n) => match n.split_once(':').filter(|_| !n.contains('[')) {
                    // Every sheet of a span.
                    Some((a, b)) => {
                        if let (Some(a), Some(b)) = (doc.sheet_index(a), doc.sheet_index(b)) {
                            out.extend((a.min(b)..=a.max(b)).map(|s| (s, rect)));
                        }
                    }
                    None => out.extend(doc.sheet_index(n).map(|s| (s, rect))),
                },
            }
        }
        Expr::Name(n) | Expr::Func(n, _)
            if depth < 8 => {
                if let Some(x) = doc.name_at(home, n).and_then(|d| d.expr.as_ref()) {
                    if x.has_relative() {
                        precedents_at(doc, home, &x.seen_from(at.0 as i64, at.1 as i64), at, depth + 1, out);
                    } else {
                        precedents_at(doc, home, x, at, depth + 1, out);
                    }
                }
            }
        _ => {}
    });
}

impl DepIndex {
    pub fn build(doc: &Doc) -> DepIndex {
        let mut ix = DepIndex::default();
        for (si, sheet) in doc.sheets.iter().enumerate() {
            for (&(r, c), cell) in &sheet.cells {
                let Some(f) = &cell.formula else { continue };
                let key = (si, r, c);
                ix.formulas.push(key);
                if is_volatile(f) {
                    ix.volatile.push(key);
                }
                let mut pre = Vec::new();
                precedents_at(doc, si, f, (r, c), 0, &mut pre);
                let mut watch = pre.clone();
                // An anchor depends on the area it spills into (to notice blocking cells).
                if let Some((h, w)) = cell.spill_size {
                    if h * w > 1 {
                        let r2 = (r + h - 1).min(MAX_ROWS - 1);
                        let c2 = (c + w - 1).min(MAX_COLS - 1);
                        watch.push((si, Rect { r1: r, c1: c, r2, c2 }));
                    }
                }
                for &(ps, rect) in &watch {
                    if rect.area() <= 16 {
                        for rr in rect.r1..=rect.r2 {
                            for cc in rect.c1..=rect.c2 {
                                if (ps, rr, cc) != key {
                                    ix.points.entry((ps, rr, cc)).or_default().push(key);
                                }
                            }
                        }
                    } else if rect.cols() <= 32 {
                        for cc in rect.c1..=rect.c2 {
                            ix.cols.entry((ps, cc)).or_default().push((rect.r1, rect.r2, key));
                        }
                    } else {
                        ix.wide.entry(ps).or_default().push((rect, key));
                    }
                }
                ix.precedents.insert(key, pre);
            }
        }
        ix
    }

    /// Formula cells that must be recalculated after `changed` cells changed.
    pub fn dirty(&self, doc: &Doc, changed: &[Key]) -> HashSet<Key> {
        let mut dirty: HashSet<Key> = HashSet::new();
        let mut queue: Vec<Key> = Vec::new();
        for &k in changed {
            if doc.sheets.get(k.0).and_then(|s| s.get(k.1, k.2)).is_some_and(|c| c.formula.is_some()) {
                dirty.insert(k);
            }
            queue.push(k);
        }
        for &k in &self.volatile {
            if dirty.insert(k) {
                queue.push(k);
            }
        }
        let mut cols: ColBuckets = HashMap::new();
        let mut wide: HashMap<usize, Vec<(Rect, Key)>> = HashMap::new();
        let mut seen: HashSet<Key> = HashSet::new();
        while let Some(k) = queue.pop() {
            if !seen.insert(k) {
                continue;
            }
            let (s, r, c) = k;
            if let Some(ds) = self.points.get(&k) {
                for &d in ds {
                    if dirty.insert(d) {
                        queue.push(d);
                    }
                }
            }
            if let Some(base) = self.cols.get(&(s, c)) {
                let bucket = cols.entry((s, c)).or_insert_with(|| base.clone());
                bucket.retain(|&(r1, r2, d)| {
                    if dirty.contains(&d) {
                        return false;
                    }
                    if r >= r1 && r <= r2 {
                        dirty.insert(d);
                        queue.push(d);
                        return false;
                    }
                    true
                });
            }
            if let Some(base) = self.wide.get(&s) {
                let list = wide.entry(s).or_insert_with(|| base.clone());
                list.retain(|&(rect, d)| {
                    if dirty.contains(&d) {
                        return false;
                    }
                    if rect.contains(r, c) {
                        dirty.insert(d);
                        queue.push(d);
                        return false;
                    }
                    true
                });
            }
        }
        dirty
    }
}

/// Dirty cells per sheet ordered by (col, row) for range queries.
struct DirtySet {
    by_sheet: HashMap<usize, BTreeSet<(u32, u32)>>,
}

impl DirtySet {
    fn new(keys: &HashSet<Key>) -> DirtySet {
        let mut by_sheet: HashMap<usize, BTreeSet<(u32, u32)>> = HashMap::new();
        for &(s, r, c) in keys {
            by_sheet.entry(s).or_default().insert((c, r));
        }
        DirtySet { by_sheet }
    }
    fn within(&self, sheet: usize, rect: Rect, out: &mut Vec<Key>) {
        let Some(set) = self.by_sheet.get(&sheet) else { return };
        if rect.cols() as usize > set.len() || rect.cols() > 256 {
            for &(c, r) in set {
                if rect.contains(r, c) {
                    out.push((sheet, r, c));
                }
            }
        } else {
            for c in rect.c1..=rect.c2 {
                for &(cc, r) in set.range((c, rect.r1)..=(c, rect.r2)) {
                    out.push((sheet, r, cc));
                }
            }
        }
    }
}

pub struct Recalc<'a> {
    pub doc: &'a mut Doc,
    pub styles: &'a Styles,
    pub now: f64,
    pub seed: u64,
    /// Repeat circular formulas: at most so often, until nothing changes by more than this.
    pub iterate: Option<(u32, f64)>,
    /// Store results as their number format shows them.
    pub as_shown: bool,
}

impl<'a> Recalc<'a> {
    /// The usual way: circular formulas are errors, results keep their digits.
    pub fn plain(doc: &'a mut Doc, styles: &'a Styles, now: f64, seed: u64) -> Recalc<'a> {
        Recalc { doc, styles, now, seed, iterate: None, as_shown: false }
    }

    /// As the workbook's own settings say.
    pub fn by_settings(doc: &'a mut Doc, styles: &'a Styles, now: f64, seed: u64) -> Recalc<'a> {
        let c = crate::misc::calc(doc);
        Recalc { doc, styles, now, seed, iterate: c.iterate.then_some((c.max_iter.clamp(1, 32_767), c.max_change.max(0.0))), as_shown: c.as_shown }
    }

    /// Repeats the formulas of a circle (and what follows them) in their order.
    fn repeat(&mut self, order: &[Key], circular: &HashSet<Key>, spilled: &mut Vec<Key>, sized: &mut bool) {
        let Some((times, small)) = self.iterate else { return };
        for &(s, r, c) in circular {
            // What an error left behind starts over from nothing.
            if matches!(self.doc.sheets[s].value(r, c), Value::Err(_) | Value::Empty) {
                self.doc.sheet_mut(s).cell_mut(r, c).value = Value::Num(0.0);
            }
        }
        for _ in 0..times {
            let mut most = 0.0f64;
            for &k in order {
                let old = self.doc.sheets[k.0].value(k.1, k.2).clone();
                let (changed, size) = self.compute(k, false);
                spilled.extend(changed);
                *sized |= size;
                if circular.contains(&k) {
                    most = most.max(match (&old, self.doc.sheets[k.0].value(k.1, k.2)) {
                        (Value::Num(a), Value::Num(b)) => (a - b).abs(),
                        (a, b) if a == b => 0.0,
                        _ => f64::INFINITY,
                    });
                }
            }
            if most < small {
                break;
            }
        }
    }

    /// Recalculates `dirty` formula cells in dependency order. Returns the cells whose
    /// spilled values changed (for another round) and whether any spill size changed.
    pub fn run(&mut self, ix: &DepIndex, dirty: &HashSet<Key>) -> (Vec<Key>, bool) {
        let dset = DirtySet::new(dirty);
        // 0 new, 1 on the path, 2 done.
        let mut state: HashMap<Key, u8> = HashMap::with_capacity(dirty.len());
        let mut circular: HashSet<Key> = HashSet::new();
        let mut spill_changed = Vec::new();
        let mut size_changed = false;
        let mut order: Vec<Key> = dirty.iter().copied().collect();
        order.sort_unstable();
        let mut stack: Vec<(Key, bool)> = Vec::new();
        let mut path: Vec<Key> = Vec::new();
        let mut buf = Vec::new();
        // With repeating on: the circle and everything after it.
        let mut later: Vec<Key> = Vec::new();
        for start in order {
            if state.get(&start).copied().unwrap_or(0) == 2 {
                continue;
            }
            stack.push((start, false));
            while let Some((k, post)) = stack.pop() {
                if post {
                    path.pop();
                    state.insert(k, 2);
                    if self.iterate.is_some() && (circular.contains(&k) || !later.is_empty()) {
                        later.push(k);
                        continue;
                    }
                    let (changed, sized) = self.compute(k, circular.contains(&k));
                    spill_changed.extend(changed);
                    size_changed |= sized;
                    continue;
                }
                match state.get(&k).copied().unwrap_or(0) {
                    2 => continue,
                    1 => {
                        // Reached again while on the path: a cycle.
                        if let Some(pos) = path.iter().position(|p| *p == k) {
                            circular.extend(path[pos..].iter().copied());
                        }
                        continue;
                    }
                    _ => {}
                }
                state.insert(k, 1);
                path.push(k);
                stack.push((k, true));
                if let Some(pre) = ix.precedents.get(&k) {
                    buf.clear();
                    for &(s, rect) in pre {
                        dset.within(s, rect, &mut buf);
                    }
                    for &p in buf.iter() {
                        if p == k {
                            // Refers to itself.
                            circular.insert(k);
                            continue;
                        }
                        match state.get(&p).copied().unwrap_or(0) {
                            2 => {}
                            1 => {
                                if let Some(pos) = path.iter().position(|x| *x == p) {
                                    circular.extend(path[pos..].iter().copied());
                                }
                            }
                            _ => stack.push((p, false)),
                        }
                    }
                }
            }
        }
        if !later.is_empty() {
            self.repeat(&later, &circular, &mut spill_changed, &mut size_changed);
        }
        (spill_changed, size_changed)
    }

    /// Evaluates one cell and stores its value (spilling arrays).
    fn compute(&mut self, k: Key, circular: bool) -> (Vec<Key>, bool) {
        let (s, r, c) = k;
        let Some(sheet) = self.doc.sheets.get(s) else { return (vec![], false) };
        let Some(cell) = sheet.get(r, c) else { return (vec![], false) };
        let Some(f) = cell.formula.clone() else { return (vec![], false) };
        let v = if circular {
            V::Err(ErrKind::Circ)
        } else {
            let seed = self.seed ^ ((s as u64) << 40) ^ ((r as u64) << 16) ^ c as u64;
            let ctx = Ctx::new(self.doc, self.styles, s, r, c, self.now, seed.wrapping_mul(0x9E3779B97F4A7C15));
            let v = eval_formula(&ctx, &f);
            if self.as_shown { ctx.as_shown(v, self.styles.num_fmt(cell.style)) } else { v }
        };
        write_result(self.doc, k, v)
    }
}

/// Stores a formula result at an anchor; arrays spill when the area is free.
pub fn write_result(doc: &mut Doc, k: Key, v: V) -> (Vec<Key>, bool) {
    let (s, r, c) = k;
    let sheet = doc.sheet_mut(s);
    let old_size = sheet.get(r, c).and_then(|x| x.spill_size);
    let mut changed: Vec<Key> = Vec::new();
    let mut old_vals: HashMap<(u32, u32), Value> = HashMap::new();
    // Clear the previous spill.
    if let Some((h, w)) = old_size {
        for rr in r..r.saturating_add(h).min(MAX_ROWS) {
            for cc in c..c.saturating_add(w).min(MAX_COLS) {
                if (rr, cc) == (r, c) {
                    continue;
                }
                if let Some(cell) = sheet.cells.get_mut(&(rr, cc)) {
                    if cell.spill_from == Some((r, c)) {
                        old_vals.insert((rr, cc), std::mem::take(&mut cell.value));
                        cell.spill_from = None;
                        sheet.tidy(rr, cc);
                    }
                }
            }
        }
    }
    let mut new_size = None;
    match v {
        V::Arr(a) if a.rows * a.cols > 1 => {
            let (h, w) = (a.rows as u32, a.cols as u32);
            new_size = Some((h, w));
            let fits = r as u64 + h as u64 <= MAX_ROWS as u64 && c as u64 + w as u64 <= MAX_COLS as u64;
            let mut blocked = !fits;
            if fits {
                let area = Rect::new(r, c, r + h - 1, c + w - 1);
                for (rr, cc, cell) in sheet.cells_in(area) {
                    if (rr, cc) != (r, c) && cell.has_content() {
                        blocked = true;
                        break;
                    }
                }
                if !blocked && sheet.merges.iter().any(|m| m.intersects(&area)) {
                    blocked = true;
                }
            }
            if blocked {
                sheet.cell_mut(r, c).value = Value::Err(ErrKind::Spill);
            } else {
                for i in 0..h {
                    for j in 0..w {
                        let val = a.get(i as usize, j as usize).to_value();
                        if i == 0 && j == 0 {
                            sheet.cell_mut(r, c).value = val;
                            continue;
                        }
                        let (rr, cc) = (r + i, c + j);
                        let cell: &mut Cell = sheet.cell_mut(rr, cc);
                        cell.spill_from = Some((r, c));
                        if old_vals.remove(&(rr, cc)).as_ref() != Some(&val) {
                            changed.push((s, rr, cc));
                        }
                        cell.value = val;
                    }
                }
            }
        }
        other => {
            sheet.cell_mut(r, c).value = other.to_value();
        }
    }
    for (pos, _) in old_vals {
        changed.push((s, pos.0, pos.1));
    }
    if let Some(cell) = sheet.cells.get_mut(&(r, c)) {
        cell.spill_size = new_size;
    }
    (changed, old_size != new_size)
}
