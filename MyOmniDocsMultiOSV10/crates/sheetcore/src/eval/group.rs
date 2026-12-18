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
//! total_depth: 0 none, 1 grand total (default), 2 grand total and subtotals; negative puts them on top.
//! sort_order: a column number of the result (row fields first, then values); negative sorts down.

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
    /// Field names (row fields, column fields, values) when known.
    names: Option<Vec<V>>,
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
    Ok(Table { names: None, show: mode >= 2, first: if mode == 1 || mode == 3 { 1 } else { 0 } })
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

// ───────────────────────── GROUPBY

fn groupby(ctx: &Ctx, args: &[Expr]) -> R<V> {
    let keys = ctx.to_arr(ctx.eval(&args[0]));
    let vals = ctx.to_arr(ctx.eval(&args[1]));
    if keys.rows != vals.rows || keys.rows == 0 {
        return Err(ErrKind::Value);
    }
    let f = lambda(ctx, &args[2])?;
    let mut t = headers(opt_int(ctx, args, 3)?, &vals)?;
    let depth = opt_int(ctx, args, 4)?.unwrap_or(1);
    if !(-2..=2).contains(&depth) {
        return Err(ErrKind::Value);
    }
    let sort = sort_keys(ctx, args, 5)?;
    let rows = filter_rows(ctx, args.get(6), t.first, keys.rows)?;
    let mut names = header_names(&t, &keys, "Row field");
    names.extend(header_names(&t, &vals, "Value"));
    t.names = Some(names);
    let nk = keys.cols;
    let groups = distinct(&keys, &rows);
    let agg = |rs: &[usize]| -> Vec<V> { (0..vals.cols).map(|c| apply(ctx, &f, &column_vals(&vals, rs, c), &column_vals(&vals, &rows, c))).collect() };
    let mut body: Vec<(Vec<V>, Vec<V>, Vec<usize>)> = groups.into_iter().map(|(k, rs)| (k.clone(), agg(&rs), rs)).collect();
    // Sort.
    for &s in sort.iter().rev() {
        let i = s.unsigned_abs() as usize;
        if i == 0 || i > nk + vals.cols {
            return Err(ErrKind::Value);
        }
        body.sort_by(|a, b| {
            let o = if i <= nk { compare(&a.0[i - 1], &b.0[i - 1]) } else { compare(&a.1[i - 1 - nk], &b.1[i - 1 - nk]) };
            if s < 0 {
                o.reverse()
            } else {
                o
            }
        });
    }
    let mut out: Vec<Vec<V>> = Vec::new();
    let grand = |out: &mut Vec<Vec<V>>| {
        let mut row = vec![total_label()];
        row.resize(nk, V::Empty);
        row.extend(agg(&rows));
        out.push(row);
    };
    if t.show {
        out.push(t.names.clone().unwrap_or_default());
    }
    if depth < 0 {
        grand(&mut out);
    }
    if depth.abs() >= 2 && nk >= 2 {
        // Keep the first-level groups together, in the order they first appear.
        let mut order: Vec<Vec<V>> = Vec::new();
        for b in &body {
            if !order.iter().any(|k| key_eq(&k[..1], &b.0[..1])) {
                order.push(b.0[..1].to_vec());
            }
        }
        for k in order {
            let members: Vec<&(Vec<V>, Vec<V>, Vec<usize>)> = body.iter().filter(|b| key_eq(&b.0[..1], &k)).collect();
            let rs: Vec<usize> = members.iter().flat_map(|b| b.2.iter().cloned()).collect();
            let mut sub = k.clone();
            sub.resize(nk, V::Empty);
            sub.extend(agg(&rs));
            if depth < 0 {
                out.push(sub.clone());
            }
            for b in &members {
                let mut row = b.0.clone();
                row.extend(b.1.clone());
                out.push(row);
            }
            if depth > 0 {
                out.push(sub);
            }
        }
    } else {
        for b in &body {
            let mut row = b.0.clone();
            row.extend(b.1.clone());
            out.push(row);
        }
    }
    if depth > 0 {
        grand(&mut out);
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
    let f = lambda(ctx, &args[3])?;
    let t = headers(opt_int(ctx, args, 4)?, &vals)?;
    let rdepth = opt_int(ctx, args, 5)?.unwrap_or(1);
    let rsort = sort_keys(ctx, args, 6)?;
    let cdepth = opt_int(ctx, args, 7)?.unwrap_or(1);
    let csort = sort_keys(ctx, args, 8)?;
    let rows = filter_rows(ctx, args.get(9), t.first, vals.rows)?;
    let relative = opt_int(ctx, args, 10)?.unwrap_or(0);
    if !(-2..=2).contains(&rdepth) || !(-2..=2).contains(&cdepth) || !(0..=4).contains(&relative) {
        return Err(ErrKind::Value);
    }
    let mut rgroups = distinct(&rkeys, &rows);
    let mut cgroups = distinct(&ckeys, &rows);
    let nv = vals.cols;
    for (groups, sort, nk) in [(&mut rgroups, &rsort, rkeys.cols), (&mut cgroups, &csort, ckeys.cols)] {
        for &s in sort.iter().rev() {
            let i = s.unsigned_abs() as usize;
            if i == 0 || i > nk + nv {
                return Err(ErrKind::Value);
            }
            // Past the fields, the number names a value column: sorted by the groups' totals.
            let mut keyed: Vec<(V, (Vec<V>, Vec<usize>))> = std::mem::take(groups)
                .into_iter()
                .map(|g| {
                    let k = if i <= nk { g.0[i - 1].clone() } else { apply(ctx, &f, &column_vals(&vals, &g.1, i - 1 - nk), &column_vals(&vals, &rows, i - 1 - nk)) };
                    (k, g)
                })
                .collect();
            keyed.sort_by(|a, b| {
                let o = compare(&a.0, &b.0);
                if s < 0 {
                    o.reverse()
                } else {
                    o
                }
            });
            *groups = keyed.into_iter().map(|(_, g)| g).collect();
        }
    }
    let inter = |a: &[usize], b: &[usize]| -> Vec<usize> { a.iter().filter(|r| b.contains(r)).cloned().collect() };
    let cell = |rs: &[usize], row_all: &[usize], col_all: &[usize], c: usize| -> V {
        if rs.is_empty() {
            return V::Empty;
        }
        let base = match relative {
            1 | 4 => row_all,
            2 => &rows[..],
            _ => col_all,
        };
        apply(ctx, &f, &column_vals(&vals, rs, c), &column_vals(&vals, base, c))
    };
    // Column layout: each column group (then the total column) × each value column.
    let mut col_specs: Vec<(Option<usize>, usize)> = Vec::new(); // (column group index or None = total, value column)
    if cdepth < 0 {
        for v in 0..nv {
            col_specs.push((None, v));
        }
    }
    for g in 0..cgroups.len() {
        for v in 0..nv {
            col_specs.push((Some(g), v));
        }
    }
    if cdepth > 0 {
        for v in 0..nv {
            col_specs.push((None, v));
        }
    }
    let nrk = rkeys.cols;
    let mut out: Vec<Vec<V>> = Vec::new();
    // Header rows: one per column field, then value names when there are several value columns.
    let vnames = header_names(&t, &vals, "Value");
    let rnames = header_names(&t, &rkeys, "Row field");
    for level in 0..ckeys.cols {
        let mut row = vec![V::Empty; nrk];
        for (g, _) in &col_specs {
            row.push(match g {
                Some(g) => cgroups[*g].0[level].clone(),
                None if level == 0 => total_label(),
                None => V::Empty,
            });
        }
        out.push(row);
    }
    if nv > 1 || t.show {
        let mut row = if t.show { rnames.clone() } else { vec![V::Empty; nrk] };
        for (_, v) in &col_specs {
            row.push(if nv > 1 || t.show { vnames[*v].clone() } else { V::Empty });
        }
        if nv > 1 || t.show {
            out.push(row);
        }
    }
    let line = |key: Vec<V>, rs: &[usize]| -> Vec<V> {
        let mut row = key;
        for (g, v) in &col_specs {
            let call = match g {
                Some(g) => cell(&inter(rs, &cgroups[*g].1), rs, &cgroups[*g].1, *v),
                None => cell(rs, rs, &rows, *v),
            };
            row.push(call);
        }
        row
    };
    let grand = |out: &mut Vec<Vec<V>>| {
        let mut k = vec![total_label()];
        k.resize(nrk, V::Empty);
        out.push(line(k, &rows));
    };
    if rdepth < 0 {
        grand(&mut out);
    }
    if rdepth.abs() >= 2 && nrk >= 2 {
        let mut order: Vec<Vec<V>> = Vec::new();
        for g in &rgroups {
            if !order.iter().any(|k| key_eq(&k[..1], &g.0[..1])) {
                order.push(g.0[..1].to_vec());
            }
        }
        for k in order {
            let members: Vec<&(Vec<V>, Vec<usize>)> = rgroups.iter().filter(|g| key_eq(&g.0[..1], &k)).collect();
            let rs: Vec<usize> = members.iter().flat_map(|g| g.1.iter().cloned()).collect();
            let mut sk = k.clone();
            sk.resize(nrk, V::Empty);
            if rdepth < 0 {
                out.push(line(sk.clone(), &rs));
            }
            for g in &members {
                out.push(line(g.0.clone(), &g.1));
            }
            if rdepth > 0 {
                out.push(line(sk, &rs));
            }
        }
    } else {
        for g in &rgroups {
            out.push(line(g.0.clone(), &g.1));
        }
    }
    if rdepth > 0 {
        grand(&mut out);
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
