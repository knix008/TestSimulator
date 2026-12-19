//! Formula auditing: precedents and dependents, a formula evaluated step by step, error checking,
//! and Go To Special.

use crate::addr::Rect;
use crate::eval::{eval_formula, Ctx, V};
use crate::formula::{print, BinOp, Expr};
use crate::model::{Doc, Sheet};
use crate::value::{num_text, ErrKind, Value};
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};

/// An error-checking result the user chose to ignore for a cell.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IgnoredError {
    pub r: u32,
    pub c: u32,
    /// error | inconsistent | numberText | omitsAdjacent | unlockedFormula
    pub kind: String,
}

// ───────────────────────── precedents and dependents

/// The ranges a cell's formula reads directly: (sheet, range).
pub fn precedents(doc: &Doc, si: usize, r: u32, c: u32) -> Vec<(usize, Rect)> {
    let mut out = Vec::new();
    if let Some(f) = doc.sheets.get(si).and_then(|s| s.get(r, c)).and_then(|x| x.formula.clone()) {
        crate::calc::precedents_at(doc, si, &f, (r, c), 0, &mut out);
    }
    out.dedup();
    out
}

/// The formula cells that read (sheet, r, c) directly.
pub fn dependents(doc: &Doc, si: usize, r: u32, c: u32) -> Vec<(usize, u32, u32)> {
    let mut out = Vec::new();
    for (s, sheet) in doc.sheets.iter().enumerate() {
        for (&(rr, cc), cell) in &sheet.cells {
            let Some(f) = &cell.formula else { continue };
            let mut refs = Vec::new();
            crate::calc::precedents_at(doc, s, f, (rr, cc), 0, &mut refs);
            if refs.iter().any(|(rs, rect)| *rs == si && rect.contains(r, c)) {
                out.push((s, rr, cc));
            }
        }
    }
    out
}

/// Every precedent (or dependent) level by level, up to `depth` levels: the cells (sheet, r, c) reached.
fn closure(doc: &Doc, si: usize, cells: &[(u32, u32)], up: bool) -> Vec<(usize, u32, u32)> {
    let mut seen: std::collections::BTreeSet<(usize, u32, u32)> = std::collections::BTreeSet::new();
    let mut frontier: Vec<(usize, u32, u32)> = cells.iter().map(|&(r, c)| (si, r, c)).collect();
    let mut guard = 0;
    while let Some((s, r, c)) = frontier.pop() {
        guard += 1;
        if guard > 50_000 {
            break;
        }
        let next: Vec<(usize, u32, u32)> = if up {
            precedents(doc, s, r, c)
                .into_iter()
                .flat_map(|(ps, rect)| {
                    let sheet = &doc.sheets[ps];
                    sheet.cells.keys().filter(move |(rr, cc)| rect.contains(*rr, *cc)).map(move |&(rr, cc)| (ps, rr, cc)).collect::<Vec<_>>()
                })
                .collect()
        } else {
            dependents(doc, s, r, c)
        };
        for k in next {
            if seen.insert(k) {
                frontier.push(k);
            }
        }
    }
    seen.into_iter().collect()
}

/// `sheet.trace`: the arrows of one level of precedents or dependents of the given cells.
pub fn trace(doc: &Doc, si: usize, cells: &[(u32, u32)], up: bool) -> Json {
    let mut arrows = Vec::new();
    for &(r, c) in cells {
        if up {
            for (ps, rect) in precedents(doc, si, r, c) {
                arrows.push(json!({ "from": { "sheet": ps, "r1": rect.r1, "c1": rect.c1, "r2": rect.r2, "c2": rect.c2 }, "to": { "sheet": si, "r": r, "c": c }, "error": is_error_range(doc, ps, &rect) }));
            }
        } else {
            for (ds, dr, dc) in dependents(doc, si, r, c) {
                arrows.push(json!({ "from": { "sheet": si, "r1": r, "c1": c, "r2": r, "c2": c }, "to": { "sheet": ds, "r": dr, "c": dc }, "error": false }));
            }
        }
    }
    Json::Array(arrows)
}

fn is_error_range(doc: &Doc, si: usize, rect: &Rect) -> bool {
    doc.sheets.get(si).is_some_and(|s| s.cells.iter().any(|(&(r, c), x)| rect.contains(r, c) && matches!(x.value, Value::Err(_))))
}

// ───────────────────────── evaluate formula

fn is_literal(e: &Expr) -> bool {
    match e {
        Expr::Num(_) | Expr::Str(_) | Expr::Bool(_) | Expr::Err(_) | Expr::Missing => true,
        Expr::Array(rows) => rows.iter().flatten().all(is_literal),
        _ => false,
    }
}

fn is_area(e: &Expr) -> bool {
    matches!(e, Expr::Ref(r) if r.b.is_some() || r.a.row.is_none() || r.a.col.is_none())
}

fn children(e: &Expr) -> Vec<&Expr> {
    match e {
        Expr::Func(_, a) => a.iter().collect(),
        Expr::Call(f, a) => std::iter::once(f.as_ref()).chain(a.iter()).collect(),
        Expr::Neg(x) | Expr::Plus(x) | Expr::Percent(x) | Expr::Paren(x) | Expr::At(x) => vec![x.as_ref()],
        Expr::Bin(_, a, b) => vec![a.as_ref(), b.as_ref()],
        Expr::Array(rows) => rows.iter().flatten().collect(),
        _ => vec![],
    }
}

fn child_mut(e: &mut Expr, i: usize) -> Option<&mut Expr> {
    match e {
        Expr::Func(_, a) => a.get_mut(i),
        Expr::Call(f, a) => {
            if i == 0 {
                Some(f.as_mut())
            } else {
                a.get_mut(i - 1)
            }
        }
        Expr::Neg(x) | Expr::Plus(x) | Expr::Percent(x) | Expr::Paren(x) | Expr::At(x) => (i == 0).then_some(x.as_mut()),
        Expr::Bin(_, a, b) => match i {
            0 => Some(a.as_mut()),
            1 => Some(b.as_mut()),
            _ => None,
        },
        Expr::Array(rows) => rows.iter_mut().flatten().nth(i),
        _ => None,
    }
}

/// Functions that need their arguments as references (or bind names), so those are not reduced first.
const KEEP_REFS: &[&str] = &[
    "ROW", "ROWS", "COLUMN", "COLUMNS", "OFFSET", "INDIRECT", "CELL", "ISREF", "ISFORMULA", "FORMULATEXT", "SUBTOTAL", "AGGREGATE",
    "COUNTBLANK", "SUMIF", "SUMIFS", "COUNTIF", "COUNTIFS", "AVERAGEIF", "AVERAGEIFS", "MAXIFS", "MINIFS", "INDEX", "AREAS", "SHEET", "ISBLANK",
];
const ATOMIC: &[&str] = &["LET", "LAMBDA", "MAP", "REDUCE", "SCAN", "MAKEARRAY", "BYROW", "BYCOL"];

/// The next part to evaluate: the leftmost innermost node whose parts are all values.
fn next(e: &Expr, top: bool, parent: Option<&str>) -> Option<Vec<usize>> {
    let atomic = matches!(e, Expr::Call(..) | Expr::At(_) | Expr::Bin(BinOp::Range | BinOp::Union | BinOp::Isect, ..)) || matches!(e, Expr::Func(n, _) if ATOMIC.contains(&n.as_str()));
    if !atomic {
        let me = match e {
            Expr::Func(n, _) => Some(n.as_str()),
            _ => None,
        };
        for (i, ch) in children(e).into_iter().enumerate() {
            if let Some(mut p) = next(ch, false, me) {
                p.insert(0, i);
                return Some(p);
            }
        }
    }
    let keep = parent.is_some_and(|f| KEEP_REFS.contains(&f));
    let reflike = |c: &Expr| matches!(c, Expr::Ref(_) | Expr::Spill(_) | Expr::Name(_) | Expr::Table(_));
    let ready = match e {
        Expr::Ref(_) | Expr::Spill(_) | Expr::Table(_) => top || (!keep && !(parent.is_some() && is_area(e))),
        Expr::Name(_) => !keep,
        Expr::Func(..) | Expr::Call(..) => atomic || children(e).iter().all(|c| is_literal(c) || reflike(c)),
        Expr::At(_) => true,
        // Areas are read by the function they are given to.
        Expr::Bin(BinOp::Range | BinOp::Union | BinOp::Isect, ..) => top || parent.is_none(),
        Expr::Neg(_) | Expr::Plus(_) | Expr::Percent(_) | Expr::Paren(_) | Expr::Bin(..) => children(e).iter().all(|c| is_literal(c)),
        _ => false,
    };
    (ready && !is_literal(e)).then(Vec::new)
}

fn node<'a>(e: &'a Expr, path: &[usize]) -> &'a Expr {
    path.iter().fold(e, |n, &i| children(n)[i])
}

fn node_mut<'a>(e: &'a mut Expr, path: &[usize]) -> &'a mut Expr {
    let mut n = e;
    for &i in path {
        n = child_mut(n, i).expect("path");
    }
    n
}

/// The formula text with the byte span of the node at `path`.
fn print_span(e: &Expr, path: Option<&[usize]>, out: &mut String) -> Option<(usize, usize)> {
    let start = out.len();
    let mut span = None;
    if path.is_some_and(|p| p.is_empty()) {
        out.push_str(&print(e));
        return Some((start, out.len()));
    }
    let sub = |i: usize| path.and_then(|p| (p[0] == i).then(|| &p[1..]));
    let mut put = |x: &Expr, i: usize, out: &mut String| {
        if let Some(s) = print_span(x, sub(i), out) {
            span = Some(s);
        }
    };
    match e {
        Expr::Func(name, args) => {
            out.push_str(name);
            out.push('(');
            for (i, a) in args.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                put(a, i, out);
            }
            out.push(')');
        }
        Expr::Call(f, args) => {
            put(f, 0, out);
            out.push('(');
            for (i, a) in args.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                put(a, i + 1, out);
            }
            out.push(')');
        }
        Expr::Neg(x) => {
            out.push('-');
            put(x, 0, out);
        }
        Expr::Plus(x) => {
            out.push('+');
            put(x, 0, out);
        }
        Expr::Percent(x) => {
            put(x, 0, out);
            out.push('%');
        }
        Expr::Paren(x) => {
            out.push('(');
            put(x, 0, out);
            out.push(')');
        }
        Expr::Bin(op, a, b) => {
            put(a, 0, out);
            out.push_str(op.text());
            put(b, 1, out);
        }
        Expr::Array(rows) => {
            out.push('{');
            let mut k = 0;
            for (i, row) in rows.iter().enumerate() {
                if i > 0 {
                    out.push(';');
                }
                for (j, item) in row.iter().enumerate() {
                    if j > 0 {
                        out.push(',');
                    }
                    put(item, k, out);
                    k += 1;
                }
            }
            out.push('}');
        }
        _ => out.push_str(&print(e)),
    }
    span
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn literal_of(v: &V, ctx: &Ctx) -> Option<Expr> {
    Some(match v {
        V::Empty => Expr::Num(0.0),
        V::Num(n) => Expr::Num(*n),
        V::Str(s) => Expr::Str(s.clone()),
        V::Bool(b) => Expr::Bool(*b),
        V::Err(e) => Expr::Err(*e),
        V::Refs(_) => return None,
        V::Arr(a) => {
            if a.rows * a.cols > 400 {
                return None;
            }
            let mut rows = Vec::new();
            for r in 0..a.rows {
                let mut row = Vec::new();
                for c in 0..a.cols {
                    row.push(literal_of(&a.data[r * a.cols + c], ctx)?);
                }
                rows.push(row);
            }
            Expr::Array(rows)
        }
        V::Ref(r) => {
            if r.rect.area() > 400 {
                return None;
            }
            let rows = (r.rect.r1..=r.rect.r2).map(|rr| (r.rect.c1..=r.rect.c2).map(|cc| literal_of(&ctx.cell(r.sheet, rr, cc), ctx)).collect::<Option<Vec<_>>>()).collect::<Option<Vec<_>>>()?;
            if rows.len() == 1 && rows[0].len() == 1 {
                rows[0][0].clone()
            } else {
                Expr::Array(rows)
            }
        }
        V::Lambda(_) => return None,
    })
}

fn display(e: &Expr) -> String {
    match e {
        Expr::Num(n) => num_text(*n),
        Expr::Str(s) => format!("\"{s}\""),
        _ => print(e),
    }
}

/// `sheet.evalSteps`: the formula of a cell evaluated one part at a time.
/// Each step: `{ text, start, end, ref? }` (the part start‥end, in UTF-16 units, is evaluated next; `ref` is set
/// when that part is a cell with a formula of its own, to step into), then `value` (that part's result).
pub fn eval_steps(wb: &Workbook, si: usize, r: u32, c: u32) -> Result<Json, String> {
    let sheet = wb.doc.sheets.get(si).ok_or("no such sheet")?;
    let cell = sheet.get(r, c).ok_or("invalid: the cell has no formula")?;
    let mut e = (*cell.formula.clone().ok_or("invalid: the cell has no formula")?).clone();
    let ctx = Ctx::new(&wb.doc, &wb.styles, si, r, c, wb.now(), wb.seed);
    let mut steps = Vec::new();
    for _ in 0..300 {
        let Some(path) = next(&e, true, None) else { break };
        let mut text = String::new();
        let (a, b) = print_span(&e, Some(&path), &mut text).unwrap_or((0, 0));
        let part = node(&e, &path).clone();
        let target = match &part {
            Expr::Ref(rf) if rf.b.is_none() && rf.a.row.is_some() && rf.a.col.is_some() && !rf.invalid => {
                let ts = match &rf.sheet {
                    Some(n) => wb.doc.sheet_index(n),
                    None => Some(si),
                };
                ts.and_then(|ts| {
                    let (tr, tc) = (rf.a.row?, rf.a.col?);
                    wb.doc.sheets[ts].get(tr, tc).and_then(|x| x.formula.as_ref()).map(|_| json!({ "sheet": ts, "r": tr, "c": tc }))
                })
            }
            _ => None,
        };
        let v = if matches!(part, Expr::Paren(_)) { None } else { Some(eval_formula(&ctx, &part)) };
        let lit = match (&part, &v) {
            (Expr::Paren(x), _) => Some((**x).clone()),
            (_, Some(v)) => literal_of(v, &ctx),
            _ => None,
        };
        let Some(lit) = lit else {
            // A part that has no value to show (a lambda, a huge range): the rest at once.
            let v = eval_formula(&ctx, &e);
            steps.push(json!({ "text": text, "start": utf16_len(&text[..a]), "end": utf16_len(&text[..b]), "value": display(&literal_of(&v, &ctx).unwrap_or(Expr::Err(ErrKind::Value))) }));
            e = literal_of(&v, &ctx).unwrap_or(Expr::Err(ErrKind::Value));
            break;
        };
        let mut step = json!({ "text": text, "start": utf16_len(&text[..a]), "end": utf16_len(&text[..b]), "value": display(&lit) });
        if let Some(t) = target {
            step["ref"] = t;
        }
        steps.push(step);
        *node_mut(&mut e, &path) = lit;
    }
    Ok(json!({ "steps": steps, "result": print(&e), "cell": format!("{}!{}", crate::formula::print_sheet_prefix(&sheet.name).trim_end_matches('!'), crate::addr::cell_name(r, c)) }))
}

// ───────────────────────── error checking

/// The formula with relative references as offsets from its cell (to compare neighbours' formulas).
fn relative_key(e: &Expr, r: u32, c: u32) -> String {
    let mut x = e.clone();
    x.refs_mut(&mut |rf| {
        for p in std::iter::once(&mut rf.a).chain(rf.b.iter_mut()) {
            if let (Some(row), false) = (p.row, p.row_abs) {
                p.row = Some(row.wrapping_sub(r).wrapping_add(1 << 30));
            }
            if let (Some(col), false) = (p.col, p.col_abs) {
                p.col = Some(col.wrapping_sub(c).wrapping_add(1 << 30));
            }
        }
    });
    format!("{x:?}")
}

fn num_at(sheet: &Sheet, r: u32, c: u32) -> bool {
    sheet.get(r, c).is_some_and(|x| x.formula.is_none() && matches!(x.value, Value::Num(_)))
}

/// `sheet.errorCheck`: the cells of a sheet the error rules flag (ignored ones left out).
pub fn error_check(wb: &Workbook, si: usize) -> Vec<Json> {
    let Some(sheet) = wb.doc.sheets.get(si) else { return vec![] };
    let ignored = |r: u32, c: u32, k: &str| sheet.ignored_errors.iter().any(|x| x.r == r && x.c == c && x.kind == k);
    let mut out = Vec::new();
    let mut push = |r: u32, c: u32, kind: &str| {
        if !ignored(r, c, kind) && out.len() < 5000 {
            out.push(json!({ "r": r, "c": c, "kind": kind }));
        }
    };
    for (&(r, c), cell) in &sheet.cells {
        if cell.spill_from.is_some() {
            continue;
        }
        match &cell.formula {
            Some(f) => {
                if matches!(cell.value, Value::Err(_)) {
                    push(r, c, "error");
                    continue;
                }
                // Inconsistent with the formulas on both sides (above and below, or left and right).
                let key = relative_key(f, r, c);
                let other = |rr: Option<u32>, cc: Option<u32>| -> Option<String> {
                    let (rr, cc) = (rr?, cc?);
                    sheet.get(rr, cc).and_then(|x| x.formula.as_ref()).map(|g| relative_key(g, rr, cc))
                };
                let (up, down) = (other(r.checked_sub(1), Some(c)), other(Some(r + 1), Some(c)));
                let (left, right) = (other(Some(r), c.checked_sub(1)), other(Some(r), Some(c + 1)));
                let differs = |a: &Option<String>, b: &Option<String>| matches!((a, b), (Some(x), Some(y)) if x == y && *x != key);
                if differs(&up, &down) || differs(&left, &right) {
                    push(r, c, "inconsistent");
                }
                // A range that stops right before more numbers.
                let mut omits = false;
                f.refs(&mut |rf, _| {
                    if rf.sheet.is_some() || rf.invalid {
                        return;
                    }
                    let Some(b) = rf.b else { return };
                    let (Some(r1), Some(r2), Some(c1), Some(c2)) = (rf.a.row, b.row, rf.a.col, b.col) else { return };
                    let rect = Rect::new(r1, c1, r2, c2);
                    if rect.c1 == rect.c2 && rect.r2 > rect.r1 {
                        let below = rect.r2 + 1;
                        if !(below == r && c == rect.c1) && num_at(sheet, below, rect.c1) && !(r > rect.r2 && r <= below && c == rect.c1) {
                            omits = true;
                        }
                    } else if rect.r1 == rect.r2 && rect.c2 > rect.c1 {
                        let right = rect.c2 + 1;
                        if !(right == c && r == rect.r1) && num_at(sheet, rect.r1, right) {
                            omits = true;
                        }
                    }
                });
                if omits {
                    push(r, c, "omitsAdjacent");
                }
                if wb.styles.get(cell.style).locked == Some(false) {
                    push(r, c, "unlockedFormula");
                }
            }
            None => {
                if let Value::Str(s) = &cell.value {
                    let t = s.trim();
                    if !t.is_empty() && t.parse::<f64>().is_ok() {
                        push(r, c, "numberText");
                    }
                }
            }
        }
    }
    out
}

// ───────────────────────── go to special

fn rects_of(mut cells: Vec<(u32, u32)>) -> Vec<Rect> {
    cells.sort_unstable();
    cells.dedup();
    // Runs along each row, then runs with the same columns on following rows merge.
    let mut runs: Vec<Rect> = Vec::new();
    for (r, c) in cells {
        match runs.last_mut() {
            Some(x) if x.r1 == r && x.c2 + 1 == c => x.c2 = c,
            _ => runs.push(Rect::new(r, c, r, c)),
        }
    }
    let mut out: Vec<Rect> = Vec::new();
    for run in runs {
        if let Some(x) = out.iter_mut().rev().take(64).find(|x| x.c1 == run.c1 && x.c2 == run.c2 && x.r2 + 1 == run.r1) {
            x.r2 = run.r1;
        } else {
            out.push(run);
        }
    }
    out.truncate(4000);
    out
}

fn value_type(v: &Value) -> &'static str {
    match v {
        Value::Num(_) => "numbers",
        Value::Str(_) => "text",
        Value::Bool(_) => "logicals",
        Value::Err(_) => "errors",
        Value::Empty => "",
    }
}

/// The current region: the block of filled cells around (r, c) bounded by empty rows and columns.
pub fn current_region(sheet: &Sheet, r: u32, c: u32) -> Rect {
    let filled = |r: u32, c: u32| sheet.get(r, c).is_some_and(|x| !matches!(x.value, Value::Empty) || !x.input.is_empty());
    let mut rect = Rect::new(r, c, r, c);
    loop {
        let mut grown = rect;
        let r1 = rect.r1.saturating_sub(1);
        let c1 = rect.c1.saturating_sub(1);
        let (r2, c2) = (rect.r2 + 1, rect.c2 + 1);
        for rr in r1..=r2 {
            for cc in c1..=c2 {
                if rect.contains(rr, cc) || !filled(rr, cc) {
                    continue;
                }
                grown = Rect::new(grown.r1.min(rr), grown.c1.min(cc), grown.r2.max(rr), grown.c2.max(cc));
            }
        }
        if grown == rect || grown.area() > 50_000_000 {
            return rect;
        }
        rect = grown;
    }
}

/// `sheet.goToSpecial`: the cells of a kind, as ranges. `within`: the selection (a single cell = the used range).
pub fn go_to_special(wb: &Workbook, si: usize, kind: &str, types: &[String], within: Option<Rect>, active: (u32, u32), all_levels: bool) -> Vec<Rect> {
    let Some(sheet) = wb.doc.sheets.get(si) else { return vec![] };
    let used = crate::pagesetup::used_range(sheet).unwrap_or(Rect::new(0, 0, 0, 0));
    let area = match within {
        Some(w) if w.area() > 1 => w,
        _ => used,
    };
    let in_area = |r: u32, c: u32| area.contains(r, c);
    let typed = |v: &Value| types.is_empty() || types.iter().any(|t| t == value_type(v));
    let cells: Vec<(u32, u32)> = match kind {
        "blanks" => {
            let mut v = Vec::new();
            for r in area.r1..=area.r2.min(area.r1 + 20_000) {
                for c in area.c1..=area.c2.min(area.c1 + 500) {
                    if sheet.get(r, c).is_none_or(|x| matches!(x.value, Value::Empty) && x.input.is_empty()) {
                        v.push((r, c));
                    }
                }
            }
            v
        }
        "constants" => sheet.cells.iter().filter(|(&(r, c), x)| in_area(r, c) && x.formula.is_none() && x.spill_from.is_none() && !matches!(x.value, Value::Empty) && typed(&x.value)).map(|(k, _)| *k).collect(),
        "formulas" => sheet.cells.iter().filter(|(&(r, c), x)| in_area(r, c) && x.formula.is_some() && typed(&x.value)).map(|(k, _)| *k).collect(),
        "errors" => sheet.cells.iter().filter(|(&(r, c), x)| in_area(r, c) && matches!(x.value, Value::Err(_))).map(|(k, _)| *k).collect(),
        "notes" => sheet.cells.iter().filter(|(&(r, c), x)| in_area(r, c) && x.note.is_some()).map(|(k, _)| *k).collect(),
        "currentRegion" => return vec![current_region(sheet, active.0, active.1)],
        "lastCell" => return vec![Rect::new(used.r2, used.c2, used.r2, used.c2)],
        "visible" => {
            let a = within.unwrap_or(used);
            let mut v = Vec::new();
            for r in a.r1..=a.r2.min(a.r1 + 20_000) {
                if sheet.hidden_rows.contains(&r) || sheet.filtered_rows.contains(&r) {
                    continue;
                }
                for c in a.c1..=a.c2.min(a.c1 + 500) {
                    if !sheet.hidden_cols.contains(&c) {
                        v.push((r, c));
                    }
                }
            }
            v
        }
        "conditional" => return sheet.conditional.iter().flat_map(|x| x.areas()).collect(),
        "validation" => return sheet.validation.iter().map(|x| x.range).collect(),
        "precedents" | "dependents" => {
            let sel: Vec<(u32, u32)> = match within {
                Some(w) => sheet.cells.keys().filter(|(r, c)| w.contains(*r, *c)).copied().collect(),
                None => vec![active],
            };
            let up = kind == "precedents";
            if all_levels {
                closure(&wb.doc, si, &sel, up).into_iter().filter(|k| k.0 == si).map(|k| (k.1, k.2)).collect()
            } else {
                let mut v = Vec::new();
                for &(r, c) in &sel {
                    if up {
                        for (ps, rect) in precedents(&wb.doc, si, r, c) {
                            if ps == si {
                                v.extend(sheet.cells.keys().filter(|(rr, cc)| rect.contains(*rr, *cc)).copied());
                            }
                        }
                    } else {
                        v.extend(dependents(&wb.doc, si, r, c).into_iter().filter(|k| k.0 == si).map(|k| (k.1, k.2)));
                    }
                }
                v
            }
        }
        _ => vec![],
    };
    rects_of(cells)
}

// ───────────────────────── api

/// The `sheet.*` methods this module answers (read-only; see API.md).
pub const METHODS: &[&str] = &["sheet.trace", "sheet.evalSteps", "sheet.errorCheck", "sheet.goToSpecial", "sheet.watch", "sheet.printHtml", "sheet.pageLayout"];

pub fn api(wb: &Workbook, method: &str, args: &Json) -> Result<Json, String> {
    let si = args.get("sheet").and_then(|v| v.as_u64()).map(|v| v as usize).unwrap_or(wb.doc.active);
    if si >= wb.doc.sheets.len() {
        return Err(format!("no sheet {si}"));
    }
    let n = |k: &str| args.get(k).and_then(|v| v.as_u64()).map(|v| v as u32);
    let cells = || -> Vec<(u32, u32)> {
        match args.get("cells").and_then(|v| v.as_array()) {
            Some(a) => a.iter().filter_map(|x| Some((x.get("r")?.as_u64()? as u32, x.get("c")?.as_u64()? as u32))).collect(),
            None => vec![(n("r").unwrap_or(0), n("c").unwrap_or(0))],
        }
    };
    match method {
        "sheet.trace" => Ok(trace(&wb.doc, si, &cells(), args.get("dir").and_then(|v| v.as_str()) != Some("dependents"))),
        "sheet.evalSteps" => eval_steps(wb, si, n("r").unwrap_or(0), n("c").unwrap_or(0)),
        "sheet.errorCheck" => Ok(Json::Array(error_check(wb, si))),
        "sheet.goToSpecial" => {
            let kind = args.get("kind").and_then(|v| v.as_str()).ok_or("invalid: kind")?;
            let types: Vec<String> = args.get("types").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            let within = args.get("within").and_then(crate::addr::rect_from_json);
            let all = args.get("all").and_then(|v| v.as_bool()).unwrap_or(false);
            Ok(json!(go_to_special(wb, si, kind, &types, within, (n("r").unwrap_or(0), n("c").unwrap_or(0)), all)))
        }
        "sheet.watch" => {
            let items = args.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            Ok(Json::Array(
                items
                    .iter()
                    .filter_map(|x| {
                        let s = x.get("sheet")?.as_u64()? as usize;
                        let (r, c) = (x.get("r")?.as_u64()? as u32, x.get("c")?.as_u64()? as u32);
                        let sheet = wb.doc.sheets.get(s)?;
                        let cell = sheet.get(r, c);
                        let name = wb.doc.names.iter().find(|d| d.refers.replace('$', "") == format!("{}{}", crate::formula::print_sheet_prefix(&sheet.name), crate::addr::cell_name(r, c))).map(|d| d.name.clone());
                        Some(json!({
                            "sheet": s, "r": r, "c": c, "sheetName": sheet.name, "cell": crate::addr::cell_name(r, c),
                            "name": name, "value": wb.display(s, r, c),
                            "formula": cell.filter(|x| x.formula.is_some()).map(|x| x.input.clone()).unwrap_or_default(),
                        }))
                    })
                    .collect(),
            ))
        }
        "sheet.printHtml" => {
            let sheets: Vec<usize> = match args.get("sheets") {
                Some(Json::Array(a)) => a.iter().filter_map(|x| x.as_u64().map(|v| v as usize)).filter(|&s| s < wb.doc.sheets.len()).collect(),
                Some(Json::String(s)) if s == "all" => vec![],
                _ => vec![si],
            };
            let selection = args.get("selection").and_then(crate::addr::rect_from_json).map(|r| (si, r));
            let file = args.get("file").and_then(|v| v.as_str()).unwrap_or("");
            // What floats over the cells comes drawn from the screen side.
            let over: Vec<crate::pagesetup::Over> = args.get("objects").cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
            let html = {
                let drawn: Vec<crate::pagesetup::Drawn> = args.get("cells").cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
                crate::pagesetup::print_html(wb, &sheets, file, selection, &over, &drawn)
            };
            let first = sheets.first().copied().unwrap_or(si);
            let (w, h) = wb.doc.sheets[first].page.paper_mm();
            Ok(json!({ "html": html, "width": w, "height": h, "pages": html.matches("<section class=\"sp").count() }))
        }
        "sheet.pageLayout" => Ok(crate::pagesetup::layout_json(&wb.doc.sheets[si], args.get("selection").and_then(crate::addr::rect_from_json))),
        other => Err(format!("unknown method: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Workbook {
        let mut wb = Workbook::new("en");
        for (r, c, i) in [(0, 0, "1"), (1, 0, "2"), (2, 0, "3"), (3, 0, "=SUM(A1:A3)"), (3, 1, "=A4*2+B1"), (0, 1, "10"), (4, 0, "=1/0"), (5, 0, "'42")] {
            wb.set_input(0, r, c, i).unwrap();
        }
        wb.recalc_all();
        wb
    }

    #[test]
    fn precedents_and_dependents() {
        let wb = book();
        assert_eq!(precedents(&wb.doc, 0, 3, 1), vec![(0, Rect::new(3, 0, 3, 0)), (0, Rect::new(0, 1, 0, 1))]);
        assert_eq!(dependents(&wb.doc, 0, 0, 0), vec![(0, 3, 0)]);
        let all = go_to_special(&wb, 0, "dependents", &[], None, (0, 0), true);
        assert_eq!(all, vec![Rect::new(3, 0, 3, 1)]);
        let t = trace(&wb.doc, 0, &[(3, 1)], true);
        assert_eq!(t.as_array().unwrap().len(), 2);
    }

    #[test]
    fn steps_of_a_formula() {
        let wb = book();
        let s = eval_steps(&wb, 0, 3, 1).unwrap();
        let steps = s["steps"].as_array().unwrap();
        assert_eq!(steps[0]["text"], "A4*2+B1");
        assert_eq!((steps[0]["start"].as_u64(), steps[0]["end"].as_u64()), (Some(0), Some(2)));
        assert_eq!(steps[0]["value"], "6");
        assert_eq!(steps[0]["ref"]["r"], 3);
        assert_eq!(steps[1]["text"], "6*2+B1");
        assert_eq!(s["result"], "22");
        let s = eval_steps(&wb, 0, 3, 0).unwrap();
        assert_eq!(s["steps"][0]["text"], "SUM(A1:A3)");
        assert_eq!(s["result"], "6");
    }

    #[test]
    fn error_rules() {
        let mut wb = book();
        let kinds: Vec<String> = error_check(&wb, 0).iter().map(|x| format!("{}{} {}", x["r"], x["c"], x["kind"].as_str().unwrap())).collect();
        assert!(kinds.contains(&"40 error".to_string()), "{kinds:?}");
        assert!(kinds.contains(&"50 numberText".to_string()), "{kinds:?}");
        wb.doc.sheet_mut(0).ignored_errors.push(IgnoredError { r: 5, c: 0, kind: "numberText".into() });
        assert!(!error_check(&wb, 0).iter().any(|x| x["kind"] == "numberText"));
        // Inconsistent: C1..C3 = A+B, C2 differs.
        let mut wb = Workbook::new("en");
        for r in 0..3 {
            let f = if r == 1 { "=A2*B2".to_string() } else { format!("=A{0}+B{0}", r + 1) };
            wb.set_input(0, r, 2, &f).unwrap();
        }
        for r in 0..4 {
            wb.set_input(0, r, 4, &format!("{}", r + 1)).unwrap();
        }
        wb.set_input(0, 0, 5, "=SUM(E1:E3)").unwrap();
        wb.recalc_all();
        let all = error_check(&wb, 0);
        assert!(all.iter().any(|x| x["r"] == 1 && x["kind"] == "inconsistent"), "{all:?}");
        assert!(all.iter().any(|x| x["c"] == 5 && x["kind"] == "omitsAdjacent"), "{all:?}");
    }

    #[test]
    fn special_cells() {
        let wb = book();
        assert_eq!(go_to_special(&wb, 0, "formulas", &[], None, (0, 0), false), vec![Rect::new(3, 0, 3, 1), Rect::new(4, 0, 4, 0)]);
        assert_eq!(go_to_special(&wb, 0, "constants", &["numbers".into()], None, (0, 0), false), vec![Rect::new(0, 0, 0, 1), Rect::new(1, 0, 2, 0)]);
        assert_eq!(go_to_special(&wb, 0, "currentRegion", &[], None, (1, 0), false), vec![Rect::new(0, 0, 5, 1)]);
        assert_eq!(go_to_special(&wb, 0, "lastCell", &[], None, (0, 0), false), vec![Rect::new(5, 1, 5, 1)]);
        let blanks = go_to_special(&wb, 0, "blanks", &[], None, (0, 0), false);
        assert!(blanks.contains(&Rect::new(1, 1, 2, 1)), "{blanks:?}");
    }

    #[test]
    fn api_ops_and_shifts() {
        use crate::api::call;
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let id = b["id"].clone();
        let ap = |ops: Json| call("sheet.apply", &json!({ "id": id, "label": "t", "ops": ops }));
        ap(json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["1"], ["2"], ["=A1+A2"]] }])).unwrap();
        ap(json!([
            { "op": "pageSetup", "sheet": 0, "setup": { "landscape": true, "margins": { "left": 0.5 }, "headerFooter": { "oddHeader": "&CTitle" } } },
            { "op": "printArea", "sheet": 0, "mode": "set", "ranges": [{ "r1": 0, "c1": 0, "r2": 9, "c2": 3 }] },
            { "op": "printTitles", "sheet": 0, "rows": [0, 0] },
            { "op": "pageBreak", "sheet": 0, "mode": "insert", "r": 5, "c": 0 },
        ]))
        .unwrap();
        let d = ap(json!([{ "op": "insertRows", "sheet": 0, "at": 2, "count": 2 }])).unwrap();
        let page = &d["sheets"][0]["page"];
        assert_eq!(page["landscape"], true);
        assert_eq!(page["margins"]["left"], 0.5);
        assert_eq!(page["margins"]["right"], 0.7);
        assert_eq!(page["rowBreaks"], json!([7]));
        assert_eq!(page["printArea"][0]["r2"], 11);
        assert_eq!(page["titleRows"], json!([0, 0]));
        // Show formulas is a view setting: not an undo step.
        let before = call("sheet.snapshot", &json!({ "id": id })).unwrap()["undoLabel"].clone();
        let d = ap(json!([{ "op": "showFormulas", "sheet": 0, "on": true }])).unwrap();
        assert_eq!(d["sheets"][0]["showFormulas"], true);
        assert_eq!(call("sheet.snapshot", &json!({ "id": id })).unwrap()["undoLabel"], before);
        assert!(ap(json!([{ "op": "pageSetup", "sheet": 0, "setup": { "pageOrder": "sideways" } }])).unwrap_err().starts_with("invalid"));
        let ph = call("sheet.printHtml", &json!({ "id": id, "sheet": 0, "file": "a.xlsx" })).unwrap();
        assert_eq!(ph["pages"], 2);
        assert!(ph["html"].as_str().unwrap().contains("Title"));
        assert_eq!(ph["width"], 297.0);
        let lay = call("sheet.pageLayout", &json!({ "id": id, "sheet": 0 })).unwrap();
        assert_eq!(lay["pages"].as_array().unwrap().len(), 2);
        let steps = call("sheet.evalSteps", &json!({ "id": id, "sheet": 0, "r": 4, "c": 0 })).unwrap();
        assert_eq!(steps["result"], "3");
        let tr = call("sheet.trace", &json!({ "id": id, "sheet": 0, "cells": [{ "r": 0, "c": 0 }], "dir": "dependents" })).unwrap();
        assert_eq!(tr[0]["to"]["r"], 4);
        let w = call("sheet.watch", &json!({ "id": id, "items": [{ "sheet": 0, "r": 4, "c": 0 }] })).unwrap();
        assert_eq!((w[0]["value"].as_str(), w[0]["formula"].as_str(), w[0]["cell"].as_str()), (Some("3"), Some("=A1+A2"), Some("A5")));
        call("sheet.close", &json!({ "id": id })).unwrap();
    }
}
