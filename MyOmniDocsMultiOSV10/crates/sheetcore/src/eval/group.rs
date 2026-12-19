//! Grouping and range functions: GROUPBY, PIVOTBY, PERCENTOF and TRIMRANGE.
//!
//! GROUPBY(row_fields, values, function, [field_headers], [total_depth], [sort_order], [filter_array],
//! [field_relationship]) and PIVOTBY(row_fields, col_fields, values, function, [field_headers],
//! [row_total_depth], [row_sort_order], [col_total_depth], [col_sort_order], [filter_array],
//! [relative_to]) spill a summary table. `function` is a LAMBDA or a function name written alone
//! (SUM, AVERAGE, PERCENTOF …). A function with two parameters receives (group values, all values) —
//! the base of "all" is chosen by `relative_to` in PIVOTBY.
//!
//! field_headers: 0 no headers, 1 headers not shown, 2 no headers but generate them, 3 headers shown;
//! left out, headers are assumed when the first value is text and the second a number.
//! total_depth: 0 none, 1 grand total (default), 2 and more subtotals of as many fields too; negative puts them on top.
//! sort_order: a column number of the result (row fields first, then values); negative sorts down. Groups stay
//! together: the groups of a field are sorted inside the group around them, unless field_relationship is 1 (a table).
//! function may also be HSTACK(…) or VSTACK(…) of several: beside or below each other, with their names.
//! relative_to: 0 column totals, 1 row totals, 2 grand total, 3 the group around on the columns, 4 on the rows.

use super::{compare, equal, to_num, Arr, Ctx, Lambda, Ref, V};
use crate::addr::Rect;
use crate::formula::Expr;
use crate::value::ErrKind;
use std::cmp::Ordering;
use std::rc::Rc;

pub const NAMES: &[&str] = &["GROUPBY", "PERCENTOF", "PIVOTBY", "TRIMRANGE"];

type R<T> = Result<T, ErrKind>;

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    let (min, max) = match name {
        "GROUPBY" => (3, 8),
        "PIVOTBY" => (4, 11),
        "PERCENTOF" => (2, 2),
        _ => (1, 3),
    };
    if args.len() < min || args.len() > max {
        return Some(V::Err(ErrKind::Value));
    }
    let r = match name {
        "GROUPBY" => groupby(ctx, args),
        "PIVOTBY" => pivotby(ctx, args),
        "PERCENTOF" => percentof(ctx, args),
        _ => trimrange(ctx, args),
    };
    Some(r.unwrap_or_else(V::Err))
}

fn percentof(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let sum = |e: &Expr| -> R<f64> {
        let a = ctx.to_arr(ctx.eval(e));
        let mut s = 0.0;
        for v in &a.data {
            match v {
                V::Num(n) => s += n,
                V::Err(e) => return Err(*e),
                _ => {}
            }
        }
        Ok(s)
    };
    let part = sum(&args[0])?;
    let all = sum(&args[1])?;
    if all == 0.0 {
        return Err(ErrKind::Div0);
    }
    Ok(V::Num(part / all))
}

fn trimrange(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let r = match ctx.eval(&args[0]) {
        V::Ref(r) => r,
        V::Err(e) => return Err(e),
        _ => return Err(ErrKind::Value),
    };
    let opt = |i: usize| -> R<i64> {
        match args.get(i).map(|a| ctx.scalar(a)) {
            None | Some(V::Empty) => Ok(3),
            Some(v) => Ok(to_num(&v)?.trunc() as i64),
        }
    };
    let (tr, tc) = (opt(1)?, opt(2)?);
    if !(0..=3).contains(&tr) || !(0..=3).contains(&tc) {
        return Err(ErrKind::Value);
    }
    Ok(V::Ref(trim_ref(ctx, &r, tr, tc)))
}

/// Cuts empty outer rows / columns off a reference (1 leading, 2 trailing, 3 both).
pub(crate) fn trim_ref(ctx: &Ctx, r: &Ref, tr: i64, tc: i64) -> Ref {
    let rect = ctx.clip(r);
    let (mut rmin, mut rmax, mut cmin, mut cmax) = (u32::MAX, 0u32, u32::MAX, 0u32);
    if let Some(s) = ctx.doc.sheets.get(r.sheet) {
        for (rr, cc, cell) in s.cells_in(rect) {
            if matches!(cell.value, crate::value::Value::Empty) {
                continue;
            }
            rmin = rmin.min(rr);
            rmax = rmax.max(rr);
            cmin = cmin.min(cc);
            cmax = cmax.max(cc);
        }
    }
    if rmin == u32::MAX {
        return Ref { sheet: r.sheet, rect: Rect { r1: rect.r1, c1: rect.c1, r2: rect.r1, c2: rect.c1 } };
    }
    let r1 = if tr & 1 != 0 { rmin } else { rect.r1 };
    let r2 = if tr & 2 != 0 { rmax } else { rect.r2 };
    let c1 = if tc & 1 != 0 { cmin } else { rect.c1 };
    let c2 = if tc & 2 != 0 { cmax } else { rect.c2 };
    Ref { sheet: r.sheet, rect: Rect { r1, c1, r2, c2 } }
}

// ───────────────────────── shared pieces

fn lambda(ctx: &Ctx, e: &Expr) -> R<Rc<Lambda>> {
    match ctx.eval(e) {
        V::Lambda(l) => Ok(l),
        V::Err(e) => Err(e),
        _ => Err(ErrKind::Value),
    }
}

fn opt_int(ctx: &Ctx, args: &[Expr], i: usize) -> R<Option<i64>> {
    match args.get(i).map(|a| ctx.scalar(a)) {
        None | Some(V::Empty) => Ok(None),
        Some(v) => Ok(Some(to_num(&v)?.trunc() as i64)),
    }
}

fn sort_keys(ctx: &Ctx, args: &[Expr], i: usize) -> R<Vec<i64>> {
    match args.get(i) {
        None | Some(Expr::Missing) => Ok(Vec::new()),
        Some(e) => {
            let a = ctx.to_arr(ctx.eval(e));
            a.data.iter().filter(|v| !v.is_empty()).map(|v| Ok(to_num(v)?.trunc() as i64)).collect()
        }
    }
}

/// Applies the aggregate to a group. Two-parameter functions also get the base values.
fn apply(ctx: &Ctx, f: &Lambda, group: &[V], base: &[V]) -> V {
    let col = |v: &[V]| V::arr(Arr::column(v.to_vec()));
    let args = if f.params.len() >= 2 { vec![col(group), col(base)] } else { vec![col(group)] };
    let r = ctx.call_lambda(f, args);
    match ctx.deref(r) {
        V::Arr(a) if a.rows == 1 && a.cols == 1 => a.data[0].clone(),
        V::Arr(_) => V::Err(ErrKind::Calc),
        V::Lambda(_) => V::Err(ErrKind::Calc),
        v => v,
    }
}

struct Table {
    show: bool,
    first: usize,
}

/// Decides on header handling from field_headers and the value column.
fn headers(mode: Option<i64>, values: &Arr) -> R<Table> {
    let mode = match mode {
        Some(m) if (0..=3).contains(&m) => m,
        Some(_) => return Err(ErrKind::Value),
        None => {
            let looks = values.rows >= 2 && matches!(values.get(0, 0), V::Str(_)) && matches!(values.get(1, 0), V::Num(_));
            if looks {
                3
            } else {
                0
            }
        }
    };
    Ok(Table { show: mode >= 2, first: if mode == 1 || mode == 3 { 1 } else { 0 } })
}

fn header_names(t: &Table, a: &Arr, label: &str) -> Vec<V> {
    (0..a.cols)
        .map(|c| if t.first == 1 { a.get(0, c).clone() } else { V::Str(if a.cols == 1 && label == "Value" { label.to_string() } else { format!("{label} {}", c + 1) }) })
        .collect()
}

fn filter_rows(ctx: &Ctx, e: Option<&Expr>, first: usize, n: usize) -> R<Vec<usize>> {
    let all: Vec<usize> = (first..n).collect();
    let Some(e) = e.filter(|e| !matches!(e, Expr::Missing)) else { return Ok(all) };
    let f = ctx.to_arr(ctx.eval(e));
    let off = if f.data.len() == n { 0 } else if f.data.len() == n - first { first } else { return Err(ErrKind::Value) };
    let mut out = Vec::new();
    for r in first..n {
        let keep = match &f.data[r - off] {
            V::Bool(b) => *b,
            V::Num(x) => *x != 0.0,
            V::Err(e) => return Err(*e),
            _ => false,
        };
        if keep {
            out.push(r);
        }
    }
    Ok(out)
}

fn row_key(a: &Arr, r: usize) -> Vec<V> {
    (0..a.cols).map(|c| a.get(r, c).clone()).collect()
}

fn key_cmp(a: &[V], b: &[V]) -> Ordering {
    for (x, y) in a.iter().zip(b) {
        let o = compare(x, y);
        if o != Ordering::Equal {
            return o;
        }
    }
    Ordering::Equal
}

fn key_eq(a: &[V], b: &[V]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| equal(x, y) || (x.is_empty() && y.is_empty()))
}

/// Distinct keys (sorted ascending) with the data rows of each.
fn distinct(a: &Arr, rows: &[usize]) -> Vec<(Vec<V>, Vec<usize>)> {
    let mut out: Vec<(Vec<V>, Vec<usize>)> = Vec::new();
    for &r in rows {
        let k = row_key(a, r);
        match out.iter_mut().find(|(x, _)| key_eq(x, &k)) {
            Some((_, list)) => list.push(r),
            None => out.push((k, vec![r])),
        }
    }
    out.sort_by(|x, y| key_cmp(&x.0, &y.0));
    out
}

fn column_vals(a: &Arr, rows: &[usize], c: usize) -> Vec<V> {
    rows.iter().map(|&r| a.get(r, c).clone()).collect()
}

fn out_arr(rows: Vec<Vec<V>>) -> V {
    let w = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    if rows.is_empty() || w == 0 {
        return V::Err(ErrKind::Calc);
    }
    let h = rows.len();
    let mut data = Vec::with_capacity(h * w);
    for mut r in rows {
        r.resize(w, V::Empty);
        data.extend(r);
    }
    V::arr(Arr::new(h, w, data))
}

fn total_label() -> V {
    V::Str("Total".into())
}

// ───────────────────────── the groups of one axis, with their subtotals

/// The functions a table shows: one, or several side by side (HSTACK) or one below the other (VSTACK).
struct Functions {
    list: Vec<(String, Rc<Lambda>)>,
    below: bool,
}

impl Functions {
    fn of(ctx: &Ctx, e: &Expr) -> R<Functions> {
        let name = |e: &Expr| match e {
            Expr::Name(n) => n.to_uppercase(),
            _ => "LAMBDA".to_string(),
        };
        match e {
            Expr::Paren(e) => Functions::of(ctx, e),
            Expr::Func(f, args) if (f == "HSTACK" || f == "VSTACK") && !args.is_empty() => {
                let list = args.iter().map(|a| Ok((name(a), lambda(ctx, a)?))).collect::<R<_>>()?;
                Ok(Functions { list, below: f == "VSTACK" })
            }
            e => Ok(Functions { list: vec![(name(e), lambda(ctx, e)?)], below: false }),
        }
    }

    fn many(&self) -> bool {
        self.list.len() > 1
    }

    /// The functions side by side in a line.
    fn across(&self) -> std::ops::Range<usize> {
        0..if self.below { 1 } else { self.list.len() }
    }

    /// The functions one below the other: a row of the table for each.
    fn down(&self) -> std::ops::Range<usize> {
        0..if self.below { self.list.len() } else { 1 }
    }

    /// The function at a place across and a place down.
    fn at(&self, across: usize, down: usize) -> &Lambda {
        &self.list[across + down].1
    }
}

/// One line of an axis: its key padded with empties, the data rows in it, and those of the group around it.
struct Line {
    key: Vec<V>,
    rows: Vec<usize>,
    parent: Vec<usize>,
}

struct Axis<'a> {
    ctx: &'a Ctx<'a>,
    keys: &'a Arr,
    vals: &'a Arr,
    f: &'a Functions,
    all: &'a [usize],
    sort: &'a [i64],
    depth: i64,
}

impl Axis<'_> {
    /// What sort key `i` (past the fields) says of some rows.
    fn value(&self, rows: &[usize], i: usize) -> V {
        let v = i - 1 - self.keys.cols;
        apply(self.ctx, self.f.at(0, 0), &column_vals(self.vals, rows, v), &column_vals(self.vals, self.all, v))
    }

    fn order(&self, groups: Vec<(Vec<V>, Vec<usize>)>, level: Option<usize>) -> Vec<(Vec<V>, Vec<usize>)> {
        let nk = self.keys.cols;
        let mut groups = groups;
        for &s in self.sort.iter().rev() {
            let i = s.unsigned_abs() as usize;
            // Inside a group only its own field and the values have a say.
            if i <= nk && level.is_some_and(|l| l != i - 1) {
                continue;
            }
            let mut keyed: Vec<(V, (Vec<V>, Vec<usize>))> = groups.into_iter().map(|g| (if i <= nk { g.0[if level.is_some() { 0 } else { i - 1 }].clone() } else { self.value(&g.1, i) }, g)).collect();
            keyed.sort_by(|a, b| if s < 0 { compare(&b.0, &a.0) } else { compare(&a.0, &b.0) });
            groups = keyed.into_iter().map(|x| x.1).collect();
        }
        groups
    }

    fn check(&self) -> R<()> {
        let (nk, most) = (self.keys.cols as u64, self.keys.cols.max(2) as u64);
        if self.depth.unsigned_abs() > most || self.sort.iter().any(|s| *s == 0 || s.unsigned_abs() > nk + self.vals.cols as u64) {
            return Err(ErrKind::Value);
        }
        Ok(())
    }

    /// All lines, the grand total too.
    fn lines(&self, flat: bool) -> R<Vec<Line>> {
        self.check()?;
        let nk = self.keys.cols;
        let mut out = Vec::new();
        if flat {
            // A table: the fields say one thing together, so there are no groups inside groups.
            if self.depth.abs() > 1 && nk > 1 {
                return Err(ErrKind::Value);
            }
            let groups = self.order(distinct(self.keys, self.all), None);
            out.extend(groups.into_iter().map(|(key, rows)| Line { key, rows, parent: self.all.to_vec() }));
        } else {
            self.inside(&mut out, &[], self.all);
        }
        if self.depth != 0 {
            let mut key = vec![total_label()];
            key.resize(nk, V::Empty);
            let total = Line { key, rows: self.all.to_vec(), parent: self.all.to_vec() };
            if self.depth < 0 {
                out.insert(0, total);
            } else {
                out.push(total);
            }
        }
        Ok(out)
    }

    fn inside(&self, out: &mut Vec<Line>, above: &[V], rows: &[usize]) {
        let level = above.len();
        let nk = self.keys.cols;
        let field = Arr::new(self.keys.rows, 1, (0..self.keys.rows).map(|r| self.keys.get(r, level).clone()).collect());
        for (k, rs) in self.order(distinct(&field, rows), Some(level)) {
            let mut key = [above, &k[..]].concat();
            if level + 1 == nk {
                out.push(Line { key, rows: rs, parent: rows.to_vec() });
                continue;
            }
            let shown = self.depth.unsigned_abs() as usize >= level + 2;
            let from = out.len();
            self.inside(out, &key, &rs);
            if shown {
                key.resize(nk, V::Empty);
                let sub = Line { key, rows: rs, parent: rows.to_vec() };
                if self.depth < 0 {
                    out.insert(from, sub);
                } else {
                    out.push(sub);
                }
            }
        }
    }
}

// ───────────────────────── GROUPBY

fn groupby(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let keys = ctx.to_arr(ctx.eval(&args[0]));
    let vals = ctx.to_arr(ctx.eval(&args[1]));
    if keys.rows != vals.rows || keys.rows == 0 {
        return Err(ErrKind::Value);
    }
    let f = Functions::of(ctx, &args[2])?;
    let t = headers(opt_int(ctx, args, 3)?, &vals)?;
    let depth = opt_int(ctx, args, 4)?.unwrap_or(1);
    let sort = sort_keys(ctx, args, 5)?;
    let rows = filter_rows(ctx, args.get(6), t.first, keys.rows)?;
    let flat = match opt_int(ctx, args, 7)?.unwrap_or(0) {
        0 => false,
        1 => true,
        _ => return Err(ErrKind::Value),
    };
    let lines = Axis { ctx, keys: &keys, vals: &vals, f: &f, all: &rows, sort: &sort, depth }.lines(flat)?;
    let mut out: Vec<Vec<V>> = Vec::new();
    if t.show {
        let mut row = header_names(&t, &keys, "Row field");
        if f.below && f.many() {
            row.push(V::Empty);
        }
        for name in header_names(&t, &vals, "Value") {
            row.extend(f.across().map(|_| name.clone()));
        }
        out.push(row);
    }
    if f.many() && !f.below {
        let mut row = vec![V::Empty; keys.cols];
        for _ in 0..vals.cols {
            row.extend(f.list.iter().map(|x| V::Str(x.0.clone())));
        }
        out.push(row);
    }
    for l in &lines {
        for d in f.down() {
            let mut row = l.key.clone();
            if f.below && f.many() {
                row.push(V::Str(f.list[d].0.clone()));
            }
            for c in 0..vals.cols {
                let (group, base) = (column_vals(&vals, &l.rows, c), column_vals(&vals, &rows, c));
                row.extend(f.across().map(|a| apply(ctx, f.at(a, d), &group, &base)));
            }
            out.push(row);
        }
    }
    Ok(out_arr(out))
}

// ───────────────────────── PIVOTBY

fn pivotby(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let rkeys = ctx.to_arr(ctx.eval(&args[0]));
    let ckeys = ctx.to_arr(ctx.eval(&args[1]));
    let vals = ctx.to_arr(ctx.eval(&args[2]));
    if rkeys.rows != vals.rows || ckeys.rows != vals.rows || vals.rows == 0 {
        return Err(ErrKind::Value);
    }
    let f = Functions::of(ctx, &args[3])?;
    let t = headers(opt_int(ctx, args, 4)?, &vals)?;
    let rdepth = opt_int(ctx, args, 5)?.unwrap_or(1);
    let rsort = sort_keys(ctx, args, 6)?;
    let cdepth = opt_int(ctx, args, 7)?.unwrap_or(1);
    let csort = sort_keys(ctx, args, 8)?;
    let rows = filter_rows(ctx, args.get(9), t.first, vals.rows)?;
    let relative = opt_int(ctx, args, 10)?.unwrap_or(0);
    if !(0..=4).contains(&relative) {
        return Err(ErrKind::Value);
    }
    let axis = |keys: &Arr, sort: &[i64], depth: i64| Axis { ctx, keys, vals: &vals, f: &f, all: &rows, sort, depth }.lines(false);
    let down = axis(&rkeys, &rsort, rdepth)?;
    let right = axis(&ckeys, &csort, cdepth)?;
    let nrk = rkeys.cols;
    let label = f.below && f.many();
    let lead = nrk + label as usize;
    // Each column: a line of the column axis, a value, a function.
    let parts: Vec<(usize, usize)> = (0..vals.cols).flat_map(|v| f.across().map(move |a| (v, a))).collect();
    let cols: Vec<(&Line, usize, usize)> = right.iter().flat_map(|l| parts.iter().map(move |(v, a)| (l, *v, *a))).collect();
    let mut out: Vec<Vec<V>> = Vec::new();
    for level in 0..ckeys.cols {
        let mut row = vec![V::Empty; lead];
        row.extend(cols.iter().map(|c| c.0.key[level].clone()));
        out.push(row);
    }
    // Then the names of the values when there are several, and of the functions.
    if vals.cols > 1 || t.show {
        let names = header_names(&t, &vals, "Value");
        let mut row = if t.show { header_names(&t, &rkeys, "Row field") } else { Vec::new() };
        row.resize(lead, V::Empty);
        row.extend(cols.iter().map(|c| names[c.1].clone()));
        out.push(row);
    }
    if f.many() && !f.below {
        let mut row = vec![V::Empty; lead];
        row.extend(cols.iter().map(|c| V::Str(f.list[c.2].0.clone())));
        out.push(row);
    }
    let both = |a: &[usize], b: &[usize]| -> Vec<usize> { a.iter().filter(|r| b.binary_search(r).is_ok()).cloned().collect() };
    let sorted = |v: &[usize]| {
        let mut v = v.to_vec();
        v.sort_unstable();
        v
    };
    for l in &down {
        for d in f.down() {
            let mut row = l.key.clone();
            if label {
                row.push(V::Str(f.list[d].0.clone()));
            }
            for (c, v, a) in &cols {
                let cell = both(&l.rows, &sorted(&c.rows));
                if cell.is_empty() {
                    row.push(V::Empty);
                    continue;
                }
                // What a share is a share of: the column, the row, everything, or the group around on either side.
                let base = match relative {
                    1 => l.rows.clone(),
                    2 => rows.clone(),
                    3 => both(&l.rows, &sorted(&c.parent)),
                    4 => both(&l.parent, &sorted(&c.rows)),
                    _ => c.rows.clone(),
                };
                row.push(apply(ctx, f.at(*a, d), &column_vals(&vals, &cell, *v), &column_vals(&vals, &base, *v)));
            }
            out.push(row);
        }
    }
    Ok(out_arr(out))
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn sales() -> crate::workbook::Workbook {
        doc(&[
            ("A1", "Region"), ("B1", "Item"), ("C1", "Sales"),
            ("A2", "East"), ("B2", "Pen"), ("C2", "10"),
            ("A3", "West"), ("B3", "Pen"), ("C3", "20"),
            ("A4", "East"), ("B4", "Ink"), ("C4", "5"),
            ("A5", "West"), ("B5", "Ink"), ("C5", "15"),
            ("A6", "East"), ("B6", "Pen"), ("C6", "30"),
        ])
    }

    fn n(wb: &crate::workbook::Workbook, f: &str) -> f64 {
        match eval(wb, f) {
            Value::Num(x) => x,
            other => panic!("{f}: {other:?}"),
        }
    }

    #[test]
    fn groupby_basics() {
        let wb = sales();
        // Headers detected: Region | Sales, East 45, West 35, Total 80.
        assert_eq!(n(&wb, "=ROWS(GROUPBY(A1:A6,C1:C6,SUM))"), 4.0);
        assert_eq!(eval(&wb, "=INDEX(GROUPBY(A1:A6,C1:C6,SUM),1,2)"), Value::Str("Sales".into()));
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A1:A6,C1:C6,SUM),2,2)"), 45.0);
        assert_eq!(eval(&wb, "=INDEX(GROUPBY(A1:A6,C1:C6,SUM),4,1)"), Value::Str("Total".into()));
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A1:A6,C1:C6,SUM),4,2)"), 80.0);
        // No headers, no totals, sorted by value descending.
        assert_eq!(eval(&wb, "=INDEX(GROUPBY(A2:A6,C2:C6,SUM,0,0,-2),1,1)"), Value::Str("East".into()));
        assert_eq!(n(&wb, "=ROWS(GROUPBY(A2:A6,C2:C6,SUM,0,0))"), 2.0);
        // A LAMBDA, a filter and PERCENTOF.
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A2:A6,C2:C6,LAMBDA(x,MAX(x)),0,0),2,2)"), 20.0);
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A2:A6,C2:C6,SUM,0,0,,B2:B6=\"Pen\"),1,2)"), 40.0);
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A2:A6,C2:C6,PERCENTOF,0,0),1,2)"), 45.0 / 80.0);
        // Two row fields with subtotals: East/Ink, East/Pen, East subtotal, West…, Total.
        assert_eq!(n(&wb, "=ROWS(GROUPBY(A2:B6,C2:C6,SUM,0,2))"), 7.0);
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A2:B6,C2:C6,SUM,0,2),3,3)"), 45.0);
        assert_eq!(n(&wb, "=INDEX(GROUPBY(A2:A6,C2:C6,COUNT,0,0),1,2)"), 3.0);
    }

    #[test]
    fn groupby_nested_and_several_functions() {
        let wb = sales();
        let s = |f: &str| eval(&wb, f);
        // East 45 (Ink 5, Pen 40) before West 35 (Ink 15, Pen 20) by value, and Pen before Ink inside.
        let f = "GROUPBY(A2:B6,C2:C6,SUM,0,2,-3)";
        assert_eq!(s(&format!("=TEXTJOIN(\",\",FALSE,TAKE({f},,-1))")), Value::Str("40,5,45,20,15,35,80".into()));
        assert_eq!(s(&format!("=TEXTJOIN(\",\",FALSE,TAKE({f},,2))")), Value::Str("East,Pen,East,Ink,East,,West,Pen,West,Ink,West,,Total,".into()));
        // As a table: every row for itself; no subtotals there.
        assert_eq!(s("=TEXTJOIN(\",\",FALSE,TAKE(GROUPBY(A2:B6,C2:C6,SUM,0,0,-3,,1),,-1))"), Value::Str("40,20,15,5".into()));
        assert_eq!(s("=GROUPBY(A2:B6,C2:C6,SUM,0,2,,,1)"), Value::Err(ErrKind::Value));
        // Totals first.
        assert_eq!(s("=TEXTJOIN(\",\",FALSE,TAKE(GROUPBY(A2:B6,C2:C6,SUM,0,-2),,-1))"), Value::Str("80,45,5,40,35,15,20".into()));
        // Two functions beside and below each other.
        assert_eq!(s("=TEXTJOIN(\",\",FALSE,GROUPBY(A2:A6,C2:C6,HSTACK(SUM,MAX),0))"), Value::Str(",SUM,MAX,East,45,30,West,35,20,Total,80,30".into()));
        assert_eq!(s("=TEXTJOIN(\",\",FALSE,GROUPBY(A2:A6,C2:C6,VSTACK(SUM,MAX),0,0))"), Value::Str("East,SUM,45,East,MAX,30,West,SUM,35,West,MAX,20".into()));
        assert_eq!(s("=GROUPBY(A2:A6,C2:C6,SUM,0,3)"), Value::Err(ErrKind::Value));
    }

    #[test]
    fn pivotby_totals_on_both_sides() {
        let wb = doc(&[
            ("A1", "x"), ("B1", "p"), ("C1", "2025"), ("D1", "1"), ("E1", "1"),
            ("A2", "x"), ("B2", "q"), ("C2", "2025"), ("D2", "2"), ("E2", "3"),
            ("A3", "x"), ("B3", "p"), ("C3", "2026"), ("D3", "1"), ("E3", "4"),
            ("A4", "y"), ("B4", "p"), ("C4", "2025"), ("D4", "1"), ("E4", "12"),
        ]);
        // Columns 2025/1, 2025/2, 2025, 2026/1, 2026, Total.
        let f = "PIVOTBY(A1:A4,C1:D4,E1:E4,SUM,0,1,,2)";
        assert_eq!(eval(&wb, &format!("=TEXTJOIN(\",\",FALSE,TAKE({f},-1))")), Value::Str("Total,13,3,16,4,4,20".into()));
        assert_eq!(eval(&wb, &format!("=TEXTJOIN(\",\",FALSE,TAKE({f},1))")), Value::Str(",2025,2025,2025,2026,2026,Total".into()));
        // Shares of the group around: on the columns (3: 1 of 2025's 4 for x), on the rows (4: x/p of x in 2025).
        assert_eq!(n(&wb, "=INDEX(PIVOTBY(A1:A4,C1:D4,E1:E4,PERCENTOF,0,0,,0,,,3),3,2)"), 0.25);
        assert_eq!(n(&wb, "=INDEX(PIVOTBY(A1:B4,C1:C4,E1:E4,PERCENTOF,0,0,,0,,,4),2,3)"), 0.25);
        assert_eq!(n(&wb, "=INDEX(PIVOTBY(A1:B4,C1:C4,E1:E4,PERCENTOF,0,0,,0,,,0),2,3)"), 1.0 / 16.0);
        assert_eq!(n(&wb, "=INDEX(PIVOTBY(A1:B4,C1:C4,E1:E4,PERCENTOF,0,0,,0,,,1),2,3)"), 0.2);
    }

    #[test]
    fn pivotby_basics() {
        let wb = sales();
        // Columns Ink | Pen | Total; rows East, West, Total.
        let f = "PIVOTBY(A2:A6,B2:B6,C2:C6,SUM,0)";
        assert_eq!(n(&wb, &format!("=ROWS({f})")), 4.0);
        assert_eq!(n(&wb, &format!("=COLUMNS({f})")), 4.0);
        assert_eq!(eval(&wb, &format!("=INDEX({f},1,2)")), Value::Str("Ink".into()));
        assert_eq!(n(&wb, &format!("=INDEX({f},2,3)")), 40.0);
        assert_eq!(n(&wb, &format!("=INDEX({f},2,4)")), 45.0);
        assert_eq!(n(&wb, &format!("=INDEX({f},4,4)")), 80.0);
        assert_eq!(n(&wb, &format!("=INDEX({f},4,2)")), 20.0);
        // Rows by their totals, largest first; then smallest first.
        let sorted = |k: i32| format!("=INDEX(PIVOTBY(A2:A6,B2:B6,C2:C6,SUM,0,1,{k}),2,1)");
        assert_eq!(eval(&wb, &sorted(-2)), Value::Str("East".into()));
        assert_eq!(eval(&wb, &sorted(2)), Value::Str("West".into()));
        // Share of the column total.
        assert_eq!(n(&wb, "=INDEX(PIVOTBY(A2:A6,B2:B6,C2:C6,PERCENTOF,0,0,,0),2,2)"), 0.25);
        assert_eq!(eval(&wb, "=PIVOTBY(A2:A6,B2:B5,C2:C6,SUM)"), Value::Err(ErrKind::Value));
    }

    #[test]
    fn files_keep_new_functions() {
        let mut wb = crate::Workbook::new("en");
        let inputs = [
            "=REGEXTEST(\"a1\",\"\\d\")",
            "=PERCENTOF(1,4)",
            "=ROWS(GROUPBY({\"a\";\"b\";\"a\"},{1;2;3},SUM,0,0))",
            "=IMTAN(\"1+i\")",
            "=BESSELK(1,1)",
            "=DSUM(A1:A2,1,A1:A2)",
            "=BAHTTEXT(1)",
        ];
        for (i, f) in inputs.iter().enumerate() {
            wb.set_input(0, i as u32 + 3, 0, f).unwrap();
        }
        wb.recalc_all();
        let bytes = crate::io::xlsx::write(&wb).unwrap();
        let mut zip = crate::util::ZipIn::open(&bytes).unwrap();
        let sheet = zip.text("xl/worksheets/sheet1.xml").unwrap();
        assert!(sheet.contains("_xlfn.REGEXTEST("), "{sheet}");
        assert!(sheet.contains("_xlfn.GROUPBY("), "{sheet}");
        assert!(sheet.contains("_xleta.SUM"), "{sheet}");
        assert!(sheet.contains("_xlfn.IMTAN("), "{sheet}");
        assert!(sheet.contains("<f>BESSELK("), "{sheet}");
        let back = crate::io::xlsx::read(&bytes).unwrap();
        for (i, f) in inputs.iter().enumerate() {
            let cell = back.doc.sheets[0].get(i as u32 + 3, 0).unwrap();
            assert_eq!(&cell.input, f);
        }
        // The binary format keeps the functions it has numbers for.
        let bytes = crate::io::xls_write::write(&wb).unwrap();
        let back = crate::io::xls_read::read(&bytes).unwrap();
        assert_eq!(back.doc.sheets[0].get(8, 0).unwrap().input, inputs[5]);
        assert_eq!(back.doc.sheets[0].get(9, 0).unwrap().input, inputs[6]);
    }

    #[test]
    fn percentof_and_trimrange() {
        let wb = doc(&[("B2", "1"), ("C4", "3"), ("A1", ""), ("E9", "")]);
        assert_eq!(n(&wb, "=PERCENTOF(B2,B2:C4)"), 0.25);
        assert_eq!(eval(&wb, "=PERCENTOF(1,0)"), Value::Err(ErrKind::Div0));
        assert_eq!(n(&wb, "=ROWS(TRIMRANGE(A1:F10))"), 3.0);
        assert_eq!(n(&wb, "=COLUMNS(TRIMRANGE(A1:F10))"), 2.0);
        assert_eq!(n(&wb, "=ROWS(TRIMRANGE(A1:F10,2))"), 4.0);
        assert_eq!(n(&wb, "=SUM(TRIMRANGE(A:F))"), 4.0);
        // The dot operators: trailing, leading and both.
        assert_eq!(n(&wb, "=ROWS(A1:.F10)"), 4.0);
        assert_eq!(n(&wb, "=ROWS(A1.:F10)"), 9.0);
        assert_eq!(n(&wb, "=ROWS(A1.:.F10)"), 3.0);
        assert_eq!(n(&wb, "=COLUMNS(A.:.F)"), 2.0);
        assert_eq!(n(&wb, "=ROWS(Sheet1!$A$1:.$F$10)"), 4.0);
    }
}
