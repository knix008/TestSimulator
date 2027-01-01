//! Lookup and reference functions, and the dynamic-array shapers (FILTER, SORT, UNIQUE, TAKE …).

use super::criteria::{has_wildcards, wildcard};
use super::{arity, compare, equal, to_bool, to_num, Arr, Ctx, Ref, V};
use crate::addr::{col_name, Rect, MAX_COLS, MAX_ROWS};
use crate::formula::{self, Expr};
use crate::tri;
use crate::value::ErrKind;
use std::cmp::Ordering;

pub const NAMES: &[&str] = &[
    "VLOOKUP", "HLOOKUP", "XLOOKUP", "LOOKUP", "INDEX", "MATCH", "XMATCH", "CHOOSE", "OFFSET", "INDIRECT", "ADDRESS", "ROW", "ROWS", "COLUMN",
    "COLUMNS", "FILTER", "SORT", "SORTBY", "UNIQUE", "HYPERLINK", "AREAS", "TAKE", "DROP", "VSTACK", "HSTACK", "CHOOSECOLS", "CHOOSEROWS",
    "TOCOL", "TOROW", "WRAPROWS", "WRAPCOLS", "EXPAND",
];

fn same_kind(a: &V, b: &V) -> bool {
    matches!((a, b), (V::Num(_), V::Num(_)) | (V::Str(_), V::Str(_)) | (V::Bool(_), V::Bool(_)))
}

fn exact_eq(x: &V, v: &V, wild: bool) -> bool {
    match (x, v) {
        (V::Str(p), V::Str(s)) if wild => wildcard(p, s),
        _ => equal(x, v),
    }
}

/// Position of `x` in `items`. mode: 0 exact, -1 exact or next smaller, 1 exact or next larger,
/// 2 wildcard; `sorted`: approximate search over sorted data (largest ≤ x for -1, smallest ≥ x for 1).
fn find(x: &V, items: &[V], mode: i32, reverse: bool, sorted: bool) -> Option<usize> {
    let wild = mode == 2 || (mode == 0 && matches!(x, V::Str(s) if has_wildcards(s)));
    let order: Box<dyn Iterator<Item = usize>> = if reverse { Box::new((0..items.len()).rev()) } else { Box::new(0..items.len()) };
    if mode == 0 || mode == 2 {
        for i in order {
            if exact_eq(x, &items[i], wild) {
                return Some(i);
            }
        }
        return None;
    }
    if sorted {
        // Sorted data: scan until the order passes x.
        let mut best = None;
        for (i, v) in items.iter().enumerate() {
            if !same_kind(x, v) {
                continue;
            }
            let c = compare(v, x);
            if mode < 0 {
                if c != Ordering::Greater {
                    best = Some(i);
                } else {
                    break;
                }
            } else if c != Ordering::Less {
                best = Some(i);
            } else {
                break;
            }
        }
        return best;
    }
    // Unsorted: the closest value on the requested side.
    let mut best: Option<usize> = None;
    for i in order {
        let v = &items[i];
        if !same_kind(x, v) {
            continue;
        }
        let c = compare(v, x);
        if c == Ordering::Equal {
            return Some(i);
        }
        let side = if mode < 0 { c == Ordering::Less } else { c == Ordering::Greater };
        if side {
            let better = match best {
                None => true,
                Some(b) => {
                    let cb = compare(v, &items[b]);
                    if mode < 0 {
                        cb == Ordering::Greater
                    } else {
                        cb == Ordering::Less
                    }
                }
            };
            if better {
                best = Some(i);
            }
        }
    }
    best
}

fn vector(a: &Arr) -> Vec<V> {
    if a.rows == 1 || a.cols == 1 {
        a.data.clone()
    } else {
        a.col(0)
    }
}

/// A row or column of a reference or array as a value (references stay references).
fn slice(ctx: &Ctx, v: &V, row: Option<usize>, col: Option<usize>) -> V {
    match v {
        V::Ref(r) => {
            let rect = r.rect;
            let (r1, r2) = match row {
                Some(i) => (rect.r1 + i as u32, rect.r1 + i as u32),
                None => (rect.r1, rect.r2),
            };
            let (c1, c2) = match col {
                Some(j) => (rect.c1 + j as u32, rect.c1 + j as u32),
                None => (rect.c1, rect.c2),
            };
            V::Ref(Ref { sheet: r.sheet, rect: Rect { r1, c1, r2, c2 } })
        }
        other => {
            let a = ctx.to_arr(other.clone());
            match (row, col) {
                (Some(i), Some(j)) => a.at(i, j),
                (Some(i), None) => V::arr(Arr::row_of(a.row(i.min(a.rows - 1)).to_vec())),
                (None, Some(j)) => V::arr(Arr::column(a.col(j.min(a.cols - 1)))),
                (None, None) => V::arr(a),
            }
        }
    }
}

fn dims(ctx: &Ctx, v: &V) -> (usize, usize) {
    match v {
        V::Ref(r) => (r.rect.rows() as usize, r.rect.cols() as usize),
        V::Arr(a) => (a.rows, a.cols),
        _ => {
            let _ = ctx;
            (1, 1)
        }
    }
}

fn vlookup(ctx: &Ctx, args: &[Expr], horizontal: bool) -> V {
    if let Some(e) = arity(args, 3, 4) {
        return e;
    }
    let x = ctx.scalar(&args[0]);
    if let V::Err(e) = x {
        return V::Err(e);
    }
    let table = ctx.eval(&args[1]);
    if let V::Err(e) = table {
        return V::Err(e);
    }
    let idx = tri!(ctx.num(&args[2])).trunc() as i64;
    let approx = tri!(ctx.opt_bool(args, 3, true));
    let a = ctx.to_arr(table);
    let (n, span) = if horizontal { (a.cols, a.rows) } else { (a.rows, a.cols) };
    let _ = n;
    if idx < 1 {
        return V::Err(ErrKind::Value);
    }
    if idx as usize > span {
        // Columns past the used area of a whole-column table are blank.
        let (h, w) = dims(ctx, &ctx.eval(&args[1]));
        let full = if horizontal { h } else { w };
        if idx as usize > full {
            return V::Err(ErrKind::Ref);
        }
    }
    let keys = if horizontal { a.row(0).to_vec() } else { a.col(0) };
    let pos = find(&x, &keys, if approx { -1 } else { 0 }, false, approx);
    match pos {
        Some(i) => {
            let k = idx as usize - 1;
            let v = if horizontal { a.at(k.min(a.rows), i) } else { a.at(i, k.min(a.cols)) };
            let v = if (horizontal && k >= a.rows) || (!horizontal && k >= a.cols) { V::Empty } else { v };
            if v.is_empty() {
                V::Num(0.0)
            } else {
                v
            }
        }
        None => V::Err(ErrKind::NA),
    }
}

fn match_fn(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let x = ctx.scalar(&args[0]);
    if let V::Err(e) = x {
        return V::Err(e);
    }
    let t = tri!(ctx.opt_num(args, 2, 1.0));
    let a = ctx.to_arr(ctx.eval(&args[1]));
    if a.rows > 1 && a.cols > 1 {
        return V::Err(ErrKind::NA);
    }
    let mode = if t > 0.0 {
        -1
    } else if t < 0.0 {
        1
    } else {
        0
    };
    let items = a.data;
    let pos = if mode == 1 {
        // Descending data: smallest value ≥ x.
        let mut best = None;
        for (i, v) in items.iter().enumerate() {
            if !same_kind(&x, v) {
                continue;
            }
            if compare(v, &x) != Ordering::Less {
                best = Some(i);
            } else {
                break;
            }
        }
        best
    } else {
        find(&x, &items, mode, false, true)
    };
    match pos {
        Some(i) => V::Num(i as f64 + 1.0),
        None => V::Err(ErrKind::NA),
    }
}

fn xmatch_pos(ctx: &Ctx, x: &V, items: &[V], match_mode: i64, search_mode: i64) -> Option<usize> {
    let _ = ctx;
    let reverse = search_mode == -1 || search_mode == -2;
    find(x, items, match_mode as i32, reverse, false)
}

fn xlookup(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 3, 6) {
        return e;
    }
    let x = ctx.scalar(&args[0]);
    if let V::Err(e) = x {
        return V::Err(e);
    }
    let look = ctx.to_arr(ctx.eval(&args[1]));
    let ret = ctx.eval(&args[2]);
    if let V::Err(e) = ret {
        return V::Err(e);
    }
    let mm = tri!(ctx.opt_num(args, 4, 0.0)) as i64;
    let sm = tri!(ctx.opt_num(args, 5, 1.0)) as i64;
    if look.rows > 1 && look.cols > 1 {
        return V::Err(ErrKind::Value);
    }
    let vertical = look.cols == 1 && look.rows >= 1 && !(look.rows == 1 && dims(ctx, &ret).0 == 1 && dims(ctx, &ret).1 > 1);
    match xmatch_pos(ctx, &x, &look.data, mm, sm) {
        Some(i) => {
            if vertical {
                slice(ctx, &ret, Some(i), None)
            } else {
                slice(ctx, &ret, None, Some(i))
            }
        }
        None => match args.get(3) {
            Some(e) if !matches!(e, Expr::Missing) => ctx.eval(e),
            _ => V::Err(ErrKind::NA),
        },
    }
}

fn lookup_fn(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let x = ctx.scalar(&args[0]);
    let a = ctx.to_arr(ctx.eval(&args[1]));
    let (keys, results) = match args.get(2) {
        Some(e) => (vector(&a), vector(&ctx.to_arr(ctx.eval(e)))),
        None => {
            if a.cols > a.rows {
                (a.row(0).to_vec(), a.row(a.rows - 1).to_vec())
            } else {
                (a.col(0), a.col(a.cols - 1))
            }
        }
    };
    match find(&x, &keys, -1, false, true) {
        Some(i) => results.get(i).cloned().unwrap_or(V::Err(ErrKind::NA)),
        None => V::Err(ErrKind::NA),
    }
}

fn index(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 1, 4) {
        return e;
    }
    let src = ctx.eval(&args[0]);
    if let V::Err(e) = src {
        return V::Err(e);
    }
    // One of several areas.
    let area = tri!(ctx.opt_num(args, 3, 1.0)) as i64;
    let src = match &src {
        V::Refs(a) if area >= 1 => match a.get(area as usize - 1) {
            Some(r) => V::Ref(*r),
            None => return V::Err(ErrKind::Ref),
        },
        _ if area == 1 => src,
        _ => return V::Err(if area < 1 { ErrKind::Value } else { ErrKind::Ref }),
    };
    let (h, w) = dims(ctx, &src);
    let mut row = tri!(ctx.opt_num(args, 1, 0.0)) as i64;
    let mut col = tri!(ctx.opt_num(args, 2, 0.0)) as i64;
    // A single row takes the one index as its column.
    if args.len() == 2 && h == 1 && w > 1 {
        col = row;
        row = 1;
    }
    if row < 0 || col < 0 || row as usize > h || col as usize > w {
        return V::Err(ErrKind::Ref);
    }
    let r = if row == 0 { None } else { Some(row as usize - 1) };
    let c = if col == 0 {
        if w == 1 {
            Some(0)
        } else {
            None
        }
    } else {
        Some(col as usize - 1)
    };
    let r = if r.is_none() && h == 1 { Some(0) } else { r };
    slice(ctx, &src, r, c)
}

fn offset(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 3, 5) {
        return e;
    }
    let base = match ctx.eval(&args[0]) {
        V::Ref(r) => r,
        V::Err(e) => return V::Err(e),
        _ => return V::Err(ErrKind::Value),
    };
    let dr = tri!(ctx.num(&args[1])).trunc() as i64;
    let dc = tri!(ctx.num(&args[2])).trunc() as i64;
    let h = tri!(ctx.opt_num(args, 3, base.rect.rows() as f64)).trunc() as i64;
    let w = tri!(ctx.opt_num(args, 4, base.rect.cols() as f64)).trunc() as i64;
    if h < 1 || w < 1 {
        return V::Err(ErrKind::Ref);
    }
    let r1 = base.rect.r1 as i64 + dr;
    let c1 = base.rect.c1 as i64 + dc;
    let r2 = r1 + h - 1;
    let c2 = c1 + w - 1;
    if r1 < 0 || c1 < 0 || r2 >= MAX_ROWS as i64 || c2 >= MAX_COLS as i64 {
        return V::Err(ErrKind::Ref);
    }
    V::Ref(Ref { sheet: base.sheet, rect: Rect { r1: r1 as u32, c1: c1 as u32, r2: r2 as u32, c2: c2 as u32 } })
}

/// "R2C3", "R[1]C[-1]" relative to the formula cell.
fn r1c1(ctx: &Ctx, text: &str) -> Option<(u32, u32)> {
    let t = text.to_ascii_uppercase();
    let rest = t.strip_prefix('R')?;
    let (rpart, cpart) = rest.split_once('C')?;
    let part = |p: &str, base: u32| -> Option<u32> {
        if p.is_empty() {
            return Some(base);
        }
        if let Some(inner) = p.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
            let d: i64 = inner.parse().ok()?;
            let v = base as i64 + d;
            return if v >= 0 { Some(v as u32) } else { None };
        }
        let v: u32 = p.parse().ok()?;
        v.checked_sub(1)
    };
    Some((part(rpart, ctx.row)?, part(cpart, ctx.col)?))
}

fn indirect(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 1, 2) {
        return e;
    }
    let text = tri!(ctx.text(&args[0]));
    let a1 = tri!(ctx.opt_bool(args, 1, true));
    if !a1 {
        let (sheet, body) = match text.rsplit_once('!') {
            Some((s, b)) => (ctx.doc.sheet_index(s.trim_matches('\'')), b.to_string()),
            None => (Some(ctx.sheet), text.clone()),
        };
        let Some(sheet) = sheet else { return V::Err(ErrKind::Ref) };
        let (a, b) = body.split_once(':').unwrap_or((&body, &body));
        return match (r1c1(ctx, a), r1c1(ctx, b)) {
            (Some((r1, c1)), Some((r2, c2))) => V::Ref(Ref { sheet, rect: Rect::new(r1, c1, r2, c2) }),
            _ => V::Err(ErrKind::Ref),
        };
    }
    match formula::parse(text.trim()) {
        Ok(Expr::Ref(r)) => match ctx.ref_of(&r) {
            Ok(r) => V::Ref(r),
            Err(e) => V::Err(e),
        },
        Ok(e @ Expr::Name(_)) => match ctx.eval(&e) {
            V::Ref(r) => V::Ref(r),
            _ => V::Err(ErrKind::Ref),
        },
        _ => V::Err(ErrKind::Ref),
    }
}

fn address(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 5) {
        return e;
    }
    let row = tri!(ctx.num(&args[0])).trunc() as i64;
    let col = tri!(ctx.num(&args[1])).trunc() as i64;
    let abs = tri!(ctx.opt_num(args, 2, 1.0)) as i64;
    let a1 = tri!(ctx.opt_bool(args, 3, true));
    let sheet = tri!(ctx.opt_text(args, 4, ""));
    if row < 1 || col < 1 || row > MAX_ROWS as i64 || col > MAX_COLS as i64 || !(1..=4).contains(&abs) {
        return V::Err(ErrKind::Value);
    }
    let (ra, ca) = match abs {
        1 => (true, true),
        2 => (true, false),
        3 => (false, true),
        _ => (false, false),
    };
    let body = if a1 {
        format!("{}{}{}{}", if ca { "$" } else { "" }, col_name(col as u32 - 1), if ra { "$" } else { "" }, row)
    } else {
        let r = if ra { row.to_string() } else { format!("[{row}]") };
        let c = if ca { col.to_string() } else { format!("[{col}]") };
        format!("R{r}C{c}")
    };
    if sheet.is_empty() {
        V::Str(body)
    } else {
        V::Str(format!("{}{}", formula::print_sheet_prefix(&sheet), body))
    }
}

fn row_col(ctx: &Ctx, args: &[Expr], row: bool) -> V {
    match args.first() {
        None | Some(Expr::Missing) => V::Num(if row { ctx.row } else { ctx.col } as f64 + 1.0),
        Some(e) => match ctx.eval(e) {
            V::Ref(r) => {
                let (a, b) = if row { (r.rect.r1, r.rect.r2) } else { (r.rect.c1, r.rect.c2) };
                if a == b || (b - a) > 100_000 {
                    V::Num(a as f64 + 1.0)
                } else {
                    let data: Vec<V> = (a..=b).map(|x| V::Num(x as f64 + 1.0)).collect();
                    V::arr(if row { Arr::column(data) } else { Arr::row_of(data) })
                }
            }
            V::Err(e) => V::Err(e),
            _ => V::Err(ErrKind::Value),
        },
    }
}

fn arr_arg(ctx: &Ctx, e: &Expr) -> Result<Arr, ErrKind> {
    match ctx.eval(e) {
        V::Err(e) => Err(e),
        v => Ok(ctx.to_arr(v)),
    }
}

fn filter(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let inc = tri!(arr_arg(ctx, &args[1]));
    let keep = |v: &V| -> Result<bool, ErrKind> {
        match v {
            V::Err(e) => Err(*e),
            V::Empty => Ok(false),
            V::Str(_) => Err(ErrKind::Value),
            other => to_bool(other),
        }
    };
    let out = if inc.cols == 1 && inc.rows == a.rows {
        let mut data = Vec::new();
        let mut n = 0;
        for r in 0..a.rows {
            if tri!(keep(inc.get(r, 0))) {
                data.extend_from_slice(a.row(r));
                n += 1;
            }
        }
        Arr::new(n, a.cols, data)
    } else if inc.rows == 1 && inc.cols == a.cols {
        let cols: Vec<usize> = (0..a.cols).filter(|&c| keep(inc.get(0, c)).unwrap_or(false)).collect();
        if let Some(e) = inc.data.iter().find_map(|v| v.err()) {
            return V::Err(e);
        }
        let mut data = Vec::new();
        for r in 0..a.rows {
            for &c in &cols {
                data.push(a.get(r, c).clone());
            }
        }
        Arr::new(a.rows, cols.len(), data)
    } else {
        return V::Err(ErrKind::Value);
    };
    if out.data.is_empty() {
        return match args.get(2) {
            Some(e) if !matches!(e, Expr::Missing) => ctx.eval(e),
            _ => V::Err(ErrKind::Calc),
        };
    }
    V::arr(out)
}

/// Sorting keys: empties last in both directions.
fn sort_cmp(a: &V, b: &V, asc: bool) -> Ordering {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        _ => {
            let c = compare(a, b);
            if asc {
                c
            } else {
                c.reverse()
            }
        }
    }
}

fn sort(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 1, 4) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let idx = tri!(ctx.opt_num(args, 1, 1.0)) as i64;
    let order = tri!(ctx.opt_num(args, 2, 1.0));
    let by_col = tri!(ctx.opt_bool(args, 3, false));
    if order != 1.0 && order != -1.0 {
        return V::Err(ErrKind::Value);
    }
    let a = if by_col { a.transpose() } else { a };
    if idx < 1 || idx as usize > a.cols {
        return V::Err(ErrKind::Value);
    }
    let k = idx as usize - 1;
    let mut rows: Vec<usize> = (0..a.rows).collect();
    rows.sort_by(|&x, &y| sort_cmp(a.get(x, k), a.get(y, k), order > 0.0));
    let mut data = Vec::with_capacity(a.data.len());
    for r in rows {
        data.extend_from_slice(a.row(r));
    }
    let out = Arr::new(a.rows, a.cols, data);
    V::arr(if by_col { out.transpose() } else { out })
}

fn sortby(ctx: &Ctx, args: &[Expr]) -> V {
    if args.len() < 2 {
        return V::Err(ErrKind::Value);
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let mut keys: Vec<(Arr, bool)> = Vec::new();
    let mut i = 1;
    while i < args.len() {
        let k = tri!(arr_arg(ctx, &args[i]));
        let order = match args.get(i + 1) {
            Some(e) if !matches!(e, Expr::Missing) => tri!(ctx.num(e)),
            _ => 1.0,
        };
        keys.push((k, order >= 0.0));
        i += 2;
    }
    let by_col = keys[0].0.rows == 1 && keys[0].0.cols > 1;
    let a = if by_col { a.transpose() } else { a };
    let n = a.rows;
    for (k, _) in &keys {
        if k.data.len() != n {
            return V::Err(ErrKind::Value);
        }
    }
    let mut rows: Vec<usize> = (0..n).collect();
    rows.sort_by(|&x, &y| {
        for (k, asc) in &keys {
            let c = sort_cmp(&k.data[x], &k.data[y], *asc);
            if c != Ordering::Equal {
                return c;
            }
        }
        Ordering::Equal
    });
    let mut data = Vec::with_capacity(a.data.len());
    for r in rows {
        data.extend_from_slice(a.row(r));
    }
    let out = Arr::new(a.rows, a.cols, data);
    V::arr(if by_col { out.transpose() } else { out })
}

fn unique(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 1, 3) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let by_col = tri!(ctx.opt_bool(args, 1, false));
    let once = tri!(ctx.opt_bool(args, 2, false));
    let a = if by_col { a.transpose() } else { a };
    let rows: Vec<Vec<V>> = (0..a.rows).map(|r| a.row(r).to_vec()).collect();
    let same = |x: &Vec<V>, y: &Vec<V>| x.iter().zip(y).all(|(p, q)| equal(p, q));
    let mut groups: Vec<(usize, usize)> = Vec::new();
    for (i, r) in rows.iter().enumerate() {
        match groups.iter_mut().find(|(first, _)| same(&rows[*first], r)) {
            Some(g) => g.1 += 1,
            None => groups.push((i, 1)),
        }
    }
    let chosen: Vec<usize> = groups.iter().filter(|(_, n)| !once || *n == 1).map(|(i, _)| *i).collect();
    if chosen.is_empty() {
        return V::Err(ErrKind::Calc);
    }
    let mut data = Vec::new();
    for i in &chosen {
        data.extend(rows[*i].iter().cloned());
    }
    let out = Arr::new(chosen.len(), a.cols, data);
    V::arr(if by_col { out.transpose() } else { out })
}

fn take_drop(ctx: &Ctx, args: &[Expr], take: bool) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let rows = match args.get(1) {
        Some(e) if !matches!(e, Expr::Missing) => Some(tri!(ctx.num(e)).trunc() as i64),
        _ => None,
    };
    let cols = match args.get(2) {
        Some(e) if !matches!(e, Expr::Missing) => Some(tri!(ctx.num(e)).trunc() as i64),
        _ => None,
    };
    let span = |n: Option<i64>, len: usize| -> (usize, usize) {
        let len_i = len as i64;
        match n {
            None => (0, len),
            Some(n) if take => {
                if n >= 0 {
                    (0, n.min(len_i) as usize)
                } else {
                    ((len_i + n).max(0) as usize, len)
                }
            }
            Some(n) => {
                if n >= 0 {
                    (n.min(len_i) as usize, len)
                } else {
                    (0, (len_i + n).max(0) as usize)
                }
            }
        }
    };
    let (r0, r1) = span(rows, a.rows);
    let (c0, c1) = span(cols, a.cols);
    if r1 <= r0 || c1 <= c0 {
        return V::Err(ErrKind::Calc);
    }
    let mut data = Vec::new();
    for r in r0..r1 {
        for c in c0..c1 {
            data.push(a.get(r, c).clone());
        }
    }
    V::arr(Arr::new(r1 - r0, c1 - c0, data))
}

fn stack(ctx: &Ctx, args: &[Expr], vertical: bool) -> V {
    if args.is_empty() {
        return V::Err(ErrKind::Value);
    }
    let mut arrs = Vec::new();
    for a in args {
        arrs.push(tri!(arr_arg(ctx, a)));
    }
    if vertical {
        let w = arrs.iter().map(|a| a.cols).max().unwrap_or(1);
        let h: usize = arrs.iter().map(|a| a.rows).sum();
        let mut data = Vec::with_capacity(w * h);
        for a in &arrs {
            for r in 0..a.rows {
                for c in 0..w {
                    data.push(if c < a.cols { a.get(r, c).clone() } else { V::Err(ErrKind::NA) });
                }
            }
        }
        V::arr(Arr::new(h, w, data))
    } else {
        let h = arrs.iter().map(|a| a.rows).max().unwrap_or(1);
        let w: usize = arrs.iter().map(|a| a.cols).sum();
        let mut data = Vec::with_capacity(w * h);
        for r in 0..h {
            for a in &arrs {
                for c in 0..a.cols {
                    data.push(if r < a.rows { a.get(r, c).clone() } else { V::Err(ErrKind::NA) });
                }
            }
        }
        V::arr(Arr::new(h, w, data))
    }
}

fn choose_lines(ctx: &Ctx, args: &[Expr], cols: bool) -> V {
    if args.len() < 2 {
        return V::Err(ErrKind::Value);
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let a = if cols { a.transpose() } else { a };
    let mut picks = Vec::new();
    for e in &args[1..] {
        for v in ctx.to_arr(ctx.eval(e)).data {
            let n = tri!(to_num(&v)).trunc() as i64;
            let idx = if n > 0 { n - 1 } else { a.rows as i64 + n };
            if n == 0 || idx < 0 || idx as usize >= a.rows {
                return V::Err(ErrKind::Value);
            }
            picks.push(idx as usize);
        }
    }
    let mut data = Vec::new();
    for &p in &picks {
        data.extend_from_slice(a.row(p));
    }
    let out = Arr::new(picks.len(), a.cols, data);
    V::arr(if cols { out.transpose() } else { out })
}

fn to_line(ctx: &Ctx, args: &[Expr], col: bool) -> V {
    if let Some(e) = arity(args, 1, 3) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let ignore = tri!(ctx.opt_num(args, 1, 0.0)) as i64;
    let by_col = tri!(ctx.opt_bool(args, 2, false));
    let src = if by_col { a.transpose() } else { a };
    let data: Vec<V> = src
        .data
        .into_iter()
        .filter(|v| match ignore {
            1 => !v.is_empty(),
            2 => v.err().is_none(),
            3 => !v.is_empty() && v.err().is_none(),
            _ => true,
        })
        .collect();
    if data.is_empty() {
        return V::Err(ErrKind::Calc);
    }
    V::arr(if col { Arr::column(data) } else { Arr::row_of(data) })
}

fn wrap(ctx: &Ctx, args: &[Expr], rows: bool) -> V {
    if let Some(e) = arity(args, 2, 3) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    if a.rows > 1 && a.cols > 1 {
        return V::Err(ErrKind::Value);
    }
    let n = tri!(ctx.num(&args[1])).trunc() as i64;
    if n < 1 {
        return V::Err(ErrKind::Num);
    }
    let pad = match args.get(2) {
        Some(e) if !matches!(e, Expr::Missing) => ctx.scalar(e),
        _ => V::Err(ErrKind::NA),
    };
    let n = n as usize;
    let len = a.data.len();
    let lines = len.div_ceil(n);
    let mut out = Arr::filled(lines, n, pad);
    for (i, v) in a.data.into_iter().enumerate() {
        out.data[i] = v;
    }
    V::arr(if rows { out } else { out.transpose() })
}

fn expand(ctx: &Ctx, args: &[Expr]) -> V {
    if let Some(e) = arity(args, 2, 4) {
        return e;
    }
    let a = tri!(arr_arg(ctx, &args[0]));
    let rows = match args.get(1) {
        Some(e) if !matches!(e, Expr::Missing) => tri!(ctx.num(e)) as usize,
        _ => a.rows,
    };
    let cols = match args.get(2) {
        Some(e) if !matches!(e, Expr::Missing) => tri!(ctx.num(e)) as usize,
        _ => a.cols,
    };
    if rows < a.rows || cols < a.cols {
        return V::Err(ErrKind::Value);
    }
    let pad = match args.get(3) {
        Some(e) if !matches!(e, Expr::Missing) => ctx.scalar(e),
        _ => V::Err(ErrKind::NA),
    };
    let mut out = Arr::filled(rows, cols, pad);
    for r in 0..a.rows {
        for c in 0..a.cols {
            out.data[r * cols + c] = a.get(r, c).clone();
        }
    }
    V::arr(out)
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "VLOOKUP" => vlookup(ctx, args, false),
        "HLOOKUP" => vlookup(ctx, args, true),
        "XLOOKUP" => xlookup(ctx, args),
        "LOOKUP" => lookup_fn(ctx, args),
        "MATCH" => match_fn(ctx, args),
        "XMATCH" => {
            if let Some(e) = arity(args, 2, 4) {
                return e;
            }
            let look = ctx.to_arr(ctx.eval(&args[1]));
            let mm = tri!(ctx.opt_num(args, 2, 0.0)) as i64;
            let sm = tri!(ctx.opt_num(args, 3, 1.0)) as i64;
            let xs = ctx.val(&args[0]);
            ctx.lift(vec![xs], &|x| match xmatch_pos(ctx, &x[0], &look.data, mm, sm) {
                Some(i) => V::Num(i as f64 + 1.0),
                None => V::Err(ErrKind::NA),
            })
        }
        "INDEX" => index(ctx, args),
        "CHOOSE" => {
            if args.len() < 2 {
                return V::Err(ErrKind::Value);
            }
            let i = tri!(ctx.num(&args[0])).trunc() as i64;
            if i < 1 || i as usize >= args.len() {
                return V::Err(ErrKind::Value);
            }
            ctx.eval(&args[i as usize])
        }
        "OFFSET" => offset(ctx, args),
        "INDIRECT" => indirect(ctx, args),
        "ADDRESS" => address(ctx, args),
        "ROW" => row_col(ctx, args, true),
        "COLUMN" => row_col(ctx, args, false),
        "ROWS" | "COLUMNS" => {
            if let Some(e) = arity(args, 1, 1) {
                return e;
            }
            let v = ctx.eval(&args[0]);
            if let V::Err(e) = v {
                return V::Err(e);
            }
            let (h, w) = dims(ctx, &v);
            V::Num(if name == "ROWS" { h } else { w } as f64)
        }
        "AREAS" => match args.first().map(|a| ctx.eval(a)) {
            Some(V::Ref(_)) => V::Num(1.0),
            Some(V::Refs(a)) => V::Num(a.len() as f64),
            Some(V::Err(e)) => V::Err(e),
            _ => V::Err(ErrKind::Value),
        },
        "HYPERLINK" => {
            if let Some(e) = arity(args, 1, 2) {
                return e;
            }
            match args.get(1) {
                Some(e) if !matches!(e, Expr::Missing) => ctx.scalar(e),
                _ => ctx.scalar(&args[0]),
            }
        }
        "FILTER" => filter(ctx, args),
        "SORT" => sort(ctx, args),
        "SORTBY" => sortby(ctx, args),
        "UNIQUE" => unique(ctx, args),
        "TAKE" => take_drop(ctx, args, true),
        "DROP" => take_drop(ctx, args, false),
        "VSTACK" => stack(ctx, args, true),
        "HSTACK" => stack(ctx, args, false),
        "CHOOSECOLS" => choose_lines(ctx, args, true),
        "CHOOSEROWS" => choose_lines(ctx, args, false),
        "TOCOL" => to_line(ctx, args, true),
        "TOROW" => to_line(ctx, args, false),
        "WRAPROWS" => wrap(ctx, args, true),
        "WRAPCOLS" => wrap(ctx, args, false),
        "EXPAND" => expand(ctx, args),
        _ => V::Err(ErrKind::Name),
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn table() -> crate::Workbook {
        doc(&[
            ("A1", "Name"),
            ("B1", "Score"),
            ("C1", "Grade"),
            ("A2", "Kim"),
            ("B2", "90"),
            ("C2", "A"),
            ("A3", "Lee"),
            ("B3", "75"),
            ("C3", "C"),
            ("A4", "Park"),
            ("B4", "82"),
            ("C4", "B"),
            ("E1", "0"),
            ("E2", "60"),
            ("E3", "70"),
            ("E4", "80"),
            ("E5", "90"),
            ("F1", "F"),
            ("F2", "D"),
            ("F3", "C"),
            ("F4", "B"),
            ("F5", "A"),
        ])
    }

    #[test]
    fn lookups() {
        let wb = table();
        assert_eq!(eval(&wb, "=VLOOKUP(\"Lee\",A2:C4,2,FALSE)"), Value::Num(75.0));
        assert_eq!(eval(&wb, "=VLOOKUP(\"lee\",A:C,3,0)"), Value::Str("C".into()));
        assert_eq!(eval(&wb, "=VLOOKUP(\"P*\",A2:C4,2,FALSE)"), Value::Num(82.0));
        assert_eq!(eval(&wb, "=VLOOKUP(\"X\",A2:C4,2,FALSE)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=VLOOKUP(85,E1:F5,2)"), Value::Str("B".into()));
        assert_eq!(eval(&wb, "=VLOOKUP(85,E1:F5,3)"), Value::Err(ErrKind::Ref));
        assert_eq!(eval(&wb, "=HLOOKUP(\"Score\",A1:C4,3,FALSE)"), Value::Num(75.0));
        assert_eq!(eval(&wb, "=MATCH(\"Park\",A1:A4,0)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=MATCH(85,E1:E5)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=MATCH(85,{100,90,80,70},-1)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=XMATCH(82,B2:B4)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=XMATCH(85,B2:B4,1)"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=XMATCH(85,B2:B4,-1)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=XLOOKUP(\"Park\",A2:A4,C2:C4)"), Value::Str("B".into()));
        assert_eq!(eval(&wb, "=XLOOKUP(\"X\",A2:A4,C2:C4,\"none\")"), Value::Str("none".into()));
        assert_eq!(eval(&wb, "=SUM(XLOOKUP(\"Lee\",A2:A4,B2:C4))"), Value::Num(75.0));
        assert_eq!(eval(&wb, "=XLOOKUP(85,E1:E5,F1:F5,,-1)"), Value::Str("B".into()));
        assert_eq!(eval(&wb, "=LOOKUP(75,E1:E5,F1:F5)"), Value::Str("C".into()));
        assert_eq!(eval(&wb, "=INDEX(A1:C4,3,1)"), Value::Str("Lee".into()));
        assert_eq!(eval(&wb, "=SUM(INDEX(A1:C4,0,2))"), Value::Num(247.0));
        assert_eq!(eval(&wb, "=INDEX({1,2,3},2)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=INDEX(A1:C4,5,1)"), Value::Err(ErrKind::Ref));
        assert_eq!(eval(&wb, "=INDEX(A2:A4,MATCH(90,B2:B4,0))"), Value::Str("Kim".into()));
        assert_eq!(eval(&wb, "=CHOOSE(2,\"a\",\"b\",\"c\")"), Value::Str("b".into()));
        assert_eq!(eval(&wb, "=SUM(OFFSET(B1,1,0,3,1))"), Value::Num(247.0));
        assert_eq!(eval(&wb, "=INDIRECT(\"B\"&2)"), Value::Num(90.0));
        assert_eq!(eval(&wb, "=SUM(INDIRECT(\"B2:B4\"))"), Value::Num(247.0));
        assert_eq!(eval(&wb, "=INDIRECT(\"R2C2\",FALSE)"), Value::Num(90.0));
        assert_eq!(eval(&wb, "=ADDRESS(2,3)"), Value::Str("$C$2".into()));
        assert_eq!(eval(&wb, "=ADDRESS(2,3,4)"), Value::Str("C2".into()));
        assert_eq!(eval(&wb, "=ADDRESS(2,3,1,FALSE)"), Value::Str("R2C3".into()));
        assert_eq!(eval(&wb, "=ADDRESS(1,1,1,TRUE,\"My sheet\")"), Value::Str("'My sheet'!$A$1".into()));
        assert_eq!(eval(&wb, "=ROW(B5)"), Value::Num(5.0));
        assert_eq!(eval(&wb, "=COLUMN(D2)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=ROWS(A1:C4)"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=COLUMNS(A:C)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=ROWS(A:A)"), Value::Num(1048576.0));
        assert_eq!(eval(&wb, "=HYPERLINK(\"https://x.test\",\"site\")"), Value::Str("site".into()));
        assert_eq!(eval(&wb, "=AREAS(A1:B2)"), Value::Num(1.0));
    }

    #[test]
    fn dynamic_arrays() {
        let wb = table();
        assert_eq!(eval(&wb, "=ROWS(FILTER(A2:C4,B2:B4>80))"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=INDEX(FILTER(A2:A4,B2:B4>80),2)"), Value::Str("Park".into()));
        assert_eq!(eval(&wb, "=FILTER(A2:A4,B2:B4>100)"), Value::Err(ErrKind::Calc));
        assert_eq!(eval(&wb, "=FILTER(A2:A4,B2:B4>100,\"none\")"), Value::Str("none".into()));
        assert_eq!(eval(&wb, "=INDEX(SORT(B2:B4),1)"), Value::Num(75.0));
        assert_eq!(eval(&wb, "=INDEX(SORT(A2:B4,2,-1),1,1)"), Value::Str("Kim".into()));
        assert_eq!(eval(&wb, "=INDEX(SORTBY(A2:A4,B2:B4),3)"), Value::Str("Kim".into()));
        assert_eq!(eval(&wb, "=ROWS(UNIQUE({1;2;2;3;1}))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=SUM(UNIQUE({1;2;2;3;1},FALSE,TRUE))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=SUM(TAKE({1,2,3;4,5,6},1))"), Value::Num(6.0));
        assert_eq!(eval(&wb, "=SUM(TAKE({1,2,3;4,5,6},-1,-2))"), Value::Num(11.0));
        assert_eq!(eval(&wb, "=SUM(DROP({1,2,3;4,5,6},1,1))"), Value::Num(11.0));
        assert_eq!(eval(&wb, "=ROWS(VSTACK({1,2},{3,4},{5,6}))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=COLUMNS(HSTACK({1,2},{3}))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=INDEX(VSTACK({1,2},{3}),2,2)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=SUM(CHOOSECOLS({1,2,3;4,5,6},1,3))"), Value::Num(14.0));
        assert_eq!(eval(&wb, "=SUM(CHOOSEROWS({1,2,3;4,5,6},-1))"), Value::Num(15.0));
        assert_eq!(eval(&wb, "=ROWS(TOCOL({1,2;3,4}))"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=INDEX(TOCOL({1,2;3,4},0,TRUE),2)"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=COLUMNS(TOROW({1,2;3,4}))"), Value::Num(4.0));
        assert_eq!(eval(&wb, "=ROWS(WRAPROWS({1,2,3,4,5},2))"), Value::Num(3.0));
        assert_eq!(eval(&wb, "=INDEX(WRAPROWS({1,2,3,4,5},2,0),3,2)"), Value::Num(0.0));
        assert_eq!(eval(&wb, "=ROWS(WRAPCOLS({1,2,3,4,5},2))"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=INDEX(EXPAND({1,2},2,3,9),2,3)"), Value::Num(9.0));
    }
}
