//! Editing operations (`sheet.apply`): every op of API.md.

use crate::addr::{rect_from_json, Rect, MAX_COLS, MAX_ROWS};
use crate::calc::Key;
use crate::eval::{compare, Ctx, V};
use crate::formula::adjust::{adjust, adjust_ref, offset_relative, Shift};
use crate::formula::{self, CRef, Expr, RefExpr};
use crate::model::{At, BookProtection, Borders, BorderSide, Cell, Chart, DataTable, DefName, Filter, Image, Note, Pivot, Rule, Scenario, Sheet, SheetProtection, SparkGroup, Style, Styles, Validation};
use crate::{outline, pivot, protect, whatif};
use crate::numfmt;
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::{Map, Value as Json};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

pub type Res<T> = Result<T, String>;

/// What a batch of ops did.
#[derive(Default)]
pub struct Effects {
    pub changed: Vec<Key>,
    /// Structure changed: recalculate everything.
    pub full: bool,
    /// At least one op is an undo step.
    pub undoable: bool,
    pub count: Option<usize>,
}

fn num(op: &Json, key: &str) -> Option<f64> {
    op.get(key).and_then(|v| v.as_f64())
}

fn u(op: &Json, key: &str) -> Res<u32> {
    num(op, key).map(|v| v.max(0.0) as u32).ok_or_else(|| format!("missing {key}"))
}

fn text<'a>(op: &'a Json, key: &str) -> Option<&'a str> {
    op.get(key).and_then(|v| v.as_str())
}

fn rect(op: &Json, key: &str) -> Res<Rect> {
    op.get(key).and_then(rect_from_json).ok_or_else(|| format!("missing range {key}"))
}

fn rects(op: &Json, key: &str) -> Res<Vec<Rect>> {
    match op.get(key) {
        Some(Json::Array(a)) => a.iter().map(|v| rect_from_json(v).ok_or_else(|| "bad range".to_string())).collect(),
        Some(v) => Ok(vec![rect_from_json(v).ok_or("bad range")?]),
        None => Err(format!("missing {key}")),
    }
}

fn sheet_of(wb: &Workbook, op: &Json) -> Res<usize> {
    let s = num(op, "sheet").map(|v| v as usize).unwrap_or(wb.doc.active);
    if s < wb.doc.sheets.len() {
        Ok(s)
    } else {
        Err(format!("no sheet {s}"))
    }
}

/// Whole-row / whole-column rectangles are cut to the used area (plus the rectangle's start).
pub fn clip_to_used(sheet: &Sheet, r: Rect) -> Rect {
    let (rows, cols) = sheet.extent();
    let mut out = r;
    if r.r2 == MAX_ROWS - 1 && r.rows() > 10_000 {
        out.r2 = rows.max(r.r1 + 1).saturating_sub(1).max(r.r1);
    }
    if r.c2 == MAX_COLS - 1 && r.cols() > 1_000 {
        out.c2 = cols.max(r.c1 + 1).saturating_sub(1).max(r.c1);
    }
    out
}

// ───────────────────────── references across the book

/// Applies a reference shift to every formula, name, and range-valued setting.
pub fn shift_all(wb: &mut Workbook, shift: &Shift) {
    let names: Vec<String> = wb.doc.sheets.iter().map(|s| s.name.clone()).collect();
    for (si, home) in names.iter().enumerate() {
        let needs = wb.doc.sheets[si].cells.values().any(|c| c.formula.is_some());
        if needs {
            let sheet = wb.doc.sheet_mut(si);
            for cell in sheet.cells.values_mut() {
                if let Some(f) = &mut cell.formula {
                    let mut e = (**f).clone();
                    if adjust(&mut e, home, shift) {
                        cell.input = format!("={}", formula::print(&e));
                        *f = Arc::new(e);
                    }
                }
            }
        }
        // Validation / conditional formulas written as text.
        let sheet = wb.doc.sheet_mut(si);
        for rule in &mut sheet.conditional {
            for v in &mut rule.values {
                adjust_text_formula(v, home, shift);
            }
        }
        for rule in &mut sheet.validation {
            for v in &mut rule.values {
                adjust_text_formula(v, home, shift);
            }
        }
        for p in &mut sheet.pivots {
            adjust_text_ref(&mut p.source, home, shift);
        }
        for g in &mut sheet.sparklines {
            for it in &mut g.items {
                adjust_text_ref(&mut it.data, home, shift);
            }
        }
        for s in &mut sheet.shapes {
            adjust_text_formula(&mut s.text_link, home, shift);
        }
        crate::misc::shift_refs(sheet, home, shift);
    }
    let first = names.first().cloned().unwrap_or_default();
    for n in &mut wb.doc.names {
        if let Some(e) = &n.expr {
            let mut e = (**e).clone();
            if adjust(&mut e, &first, shift) {
                n.refers = formula::print(&e);
                n.expr = Some(Arc::new(e));
            }
        }
    }
    wb.invalidate();
}

fn adjust_text_formula(v: &mut String, home: &str, shift: &Shift) {
    if let Some(body) = v.strip_prefix('=') {
        if let Ok(mut e) = formula::parse(body) {
            if adjust(&mut e, home, shift) {
                *v = format!("={}", formula::print(&e));
            }
        }
    }
}

/// A range written as text (`Sheet1!A1:B5`) after a shift (left as is when deleted).
fn adjust_text_ref(v: &mut String, home: &str, shift: &Shift) {
    if let Ok(Expr::Ref(mut r)) = formula::parse(v.trim_start_matches('=')) {
        if adjust_ref(&mut r, home, shift) && !r.invalid {
            *v = formula::print_ref(&r).replace('$', "");
        }
    }
}

fn shift_at(a: At, home: &str, shift: &Shift) -> Option<At> {
    shift_rect(Rect::cell(a.r, a.c), home, shift).map(|r| At { r: r.r1, c: r.c1 })
}

fn rect_ref(r: Rect) -> RefExpr {
    RefExpr {
        sheet: None,
        a: CRef { row: Some(r.r1), col: Some(r.c1), row_abs: true, col_abs: true },
        b: Some(CRef { row: Some(r.r2), col: Some(r.c2), row_abs: true, col_abs: true }),
        invalid: false,
    }
}

/// A rectangle on `home` after a shift (None when deleted).
pub fn shift_rect(r: Rect, home: &str, shift: &Shift) -> Option<Rect> {
    let mut x = rect_ref(r);
    adjust_ref(&mut x, home, shift);
    if x.invalid {
        return None;
    }
    let b = x.b.unwrap_or(x.a);
    Some(Rect::new(x.a.row?, x.a.col?, b.row?, b.col?))
}

/// Moves range-valued sheet settings (merges, rules, filter, charts) of sheet `si`.
fn shift_sheet_ranges(sheet: &mut Sheet, shift: &Shift) {
    let home = sheet.name.clone();
    sheet.merges = sheet.merges.iter().filter_map(|m| shift_rect(*m, &home, shift)).filter(|m| m.area() > 1).collect();
    sheet.conditional.retain_mut(|r| match shift_rect(r.range, &home, shift) {
        Some(x) => {
            r.range = x;
            true
        }
        None => false,
    });
    sheet.validation.retain_mut(|r| match shift_rect(r.range, &home, shift) {
        Some(x) => {
            r.range = x;
            true
        }
        None => false,
    });
    if let Some(f) = &mut sheet.filter {
        match shift_rect(f.range, &home, shift) {
            Some(x) => {
                let dc = x.c1 as i64 - f.range.c1 as i64;
                if dc != 0 {
                    f.columns = f.columns.iter().map(|(k, v)| (((k.parse::<i64>().unwrap_or(0)) + dc).to_string(), v.clone())).collect();
                }
                f.range = x;
            }
            None => sheet.filter = None,
        }
    }
    sheet.data_tables.retain_mut(|t| match shift_rect(t.range, &home, shift) {
        Some(x) => {
            t.range = x;
            t.row_input = t.row_input.and_then(|a| shift_at(a, &home, shift));
            t.col_input = t.col_input.and_then(|a| shift_at(a, &home, shift));
            t.row_input.is_some() || t.col_input.is_some()
        }
        None => false,
    });
    sheet.tables.retain_mut(|t| match shift_rect(t.range, &home, shift) {
        Some(x) => {
            let dc = x.c1 as i64 - t.range.c1 as i64;
            if dc != 0 {
                t.filter = t.filter.iter().map(|(k, v)| (((k.parse::<i64>().unwrap_or(0)) + dc).to_string(), v.clone())).collect();
            }
            t.range = x;
            true
        }
        None => false,
    });
    sheet.pivots.retain_mut(|p| {
        let at = shift_at(At { r: p.r, c: p.c }, &home, shift);
        if let Some(a) = at {
            p.r = a.r;
            p.c = a.c;
            p.range = p.range.and_then(|x| shift_rect(x, &home, shift));
        }
        at.is_some()
    });
    for g in &mut sheet.sparklines {
        g.items.retain_mut(|it| match shift_at(At { r: it.r, c: it.c }, &home, shift) {
            Some(a) => {
                it.r = a.r;
                it.c = a.c;
                true
            }
            None => false,
        });
    }
    sheet.sparklines.retain(|g| !g.items.is_empty());
    for sc in &mut sheet.scenarios {
        let mut cells = Vec::new();
        let mut values = Vec::new();
        for (a, v) in sc.cells.iter().zip(sc.values.iter().chain(std::iter::repeat(&String::new()))) {
            if let Some(a) = shift_at(*a, &home, shift) {
                cells.push(a);
                values.push(v.clone());
            }
        }
        sc.cells = cells;
        sc.values = values;
    }
    crate::pagesetup::shift(sheet, &|r| shift_rect(r, &home, shift));
    for ch in &mut sheet.charts {
        if let Ok(Expr::Ref(mut r)) = formula::parse(&ch.data) {
            adjust_ref(&mut r, &home, shift);
            if !r.invalid {
                ch.data = formula::print_ref(&r).replace('$', "");
            }
        }
        crate::chartx::shift_own_series(ch, &|r| shift_rect(r, &home, shift));
    }
}

/// Spilled cells are dropped before structure changes; recalculation spills again.
fn strip_spills(sheet: &mut Sheet) {
    let keys: Vec<(u32, u32)> = sheet.cells.iter().filter(|(_, c)| c.spill_from.is_some() || c.spill_size.is_some()).map(|(k, _)| *k).collect();
    for k in keys {
        if let Some(c) = sheet.cells.get_mut(&k) {
            if c.spill_from.is_some() {
                c.spill_from = None;
                c.value = Value::Empty;
            }
            c.spill_size = None;
        }
        sheet.tidy(k.0, k.1);
    }
}

fn shift_map<T: Clone>(m: &BTreeMap<u32, T>, at: u32, n: i64) -> BTreeMap<u32, T> {
    let mut out = BTreeMap::new();
    for (k, v) in m {
        if n < 0 && *k >= at && (*k as i64) < at as i64 - n {
            continue;
        }
        let nk = if *k >= at { *k as i64 + n } else { *k as i64 };
        if nk >= 0 {
            out.insert(nk as u32, v.clone());
        }
    }
    out
}

fn shift_set(m: &BTreeSet<u32>, at: u32, n: i64) -> BTreeSet<u32> {
    let map: BTreeMap<u32, ()> = m.iter().map(|k| (*k, ())).collect();
    shift_map(&map, at, n).into_keys().collect()
}

/// Inserts (n > 0) or deletes (n < 0) rows or columns.
fn rows_cols(wb: &mut Workbook, si: usize, at: u32, n: i64, rows: bool) -> Res<()> {
    let name = wb.doc.sheets[si].name.clone();
    let count = n.unsigned_abs() as u32;
    if count == 0 {
        return Ok(());
    }
    let shift = match (rows, n > 0) {
        (true, true) => Shift::InsertRows { sheet: name.clone(), at, n: count },
        (true, false) => Shift::DeleteRows { sheet: name.clone(), at, n: count },
        (false, true) => Shift::InsertCols { sheet: name.clone(), at, n: count },
        (false, false) => Shift::DeleteCols { sheet: name.clone(), at, n: count },
    };
    let grid = crate::shapes::has_objects(&wb.doc.sheets[si]).then(|| crate::shapes::Grid::of(&wb.doc.sheets[si]));
    {
        let sheet = wb.doc.sheet_mut(si);
        strip_spills(sheet);
        let limit = if rows { MAX_ROWS } else { MAX_COLS };
        let mut cells = BTreeMap::new();
        for ((r, c), cell) in std::mem::take(&mut sheet.cells) {
            let v = if rows { r } else { c };
            let nv = if v < at {
                v as i64
            } else if n < 0 && (v as i64) < at as i64 + count as i64 {
                continue;
            } else {
                v as i64 + n
            };
            if nv < 0 || nv >= limit as i64 {
                continue;
            }
            let key = if rows { (nv as u32, c) } else { (r, nv as u32) };
            cells.insert(key, cell);
        }
        sheet.cells = cells;
        if rows {
            sheet.row_heights = shift_map(&sheet.row_heights, at, n);
            sheet.hidden_rows = shift_set(&sheet.hidden_rows, at, n);
            sheet.row_levels = shift_map(&sheet.row_levels, at, n);
            sheet.collapsed_rows = shift_set(&sheet.collapsed_rows, at, n);
        } else {
            sheet.col_widths = shift_map(&sheet.col_widths, at, n);
            sheet.hidden_cols = shift_set(&sheet.hidden_cols, at, n);
            sheet.col_levels = shift_map(&sheet.col_levels, at, n);
            sheet.collapsed_cols = shift_set(&sheet.collapsed_cols, at, n);
        }
        shift_sheet_ranges(sheet, &shift);
        if let Some(g) = grid {
            crate::shapes::follow(sheet, &g, Some(crate::shapes::Change { rows, at, n }));
        }
    }
    shift_all(wb, &shift);
    Ok(())
}

/// Ops that change the sizes of rows or columns: what floats over the cells follows them.
fn resizes(kind: &str) -> bool {
    matches!(kind, "colWidth" | "rowHeight" | "autoFit" | "hide" | "filter" | "filterColumn" | "tableFilter" | "slicerSelect" | "outlineCollapse" | "outlineLevel" | "group" | "ungroup" | "subtotal" | "removeSubtotals" | "clearOutline")
}

/// Inserts or deletes cells inside a rectangle, shifting the rest of the band.
pub(crate) fn shift_cells(wb: &mut Workbook, si: usize, r: Rect, dir: &str) -> Res<()> {
    let name = wb.doc.sheets[si].name.clone();
    let shift = match dir {
        "down" => Shift::CellsDown { sheet: name.clone(), c1: r.c1, c2: r.c2, at: r.r1, n: r.rows() },
        "up" => Shift::CellsUp { sheet: name.clone(), c1: r.c1, c2: r.c2, at: r.r1, n: r.rows() },
        "right" => Shift::CellsRight { sheet: name.clone(), r1: r.r1, r2: r.r2, at: r.c1, n: r.cols() },
        "left" => Shift::CellsLeft { sheet: name.clone(), r1: r.r1, r2: r.r2, at: r.c1, n: r.cols() },
        _ => return Err(format!("bad shift {dir}")),
    };
    {
        let sheet = wb.doc.sheet_mut(si);
        strip_spills(sheet);
        let mut cells = BTreeMap::new();
        for ((rr, cc), cell) in std::mem::take(&mut sheet.cells) {
            let (mut nr, mut nc) = (rr as i64, cc as i64);
            match dir {
                "down" if cc >= r.c1 && cc <= r.c2 && rr >= r.r1 => nr += r.rows() as i64,
                "up" if cc >= r.c1 && cc <= r.c2 && rr >= r.r1 => {
                    if rr <= r.r2 {
                        continue;
                    }
                    nr -= r.rows() as i64;
                }
                "right" if rr >= r.r1 && rr <= r.r2 && cc >= r.c1 => nc += r.cols() as i64,
                "left" if rr >= r.r1 && rr <= r.r2 && cc >= r.c1 => {
                    if cc <= r.c2 {
                        continue;
                    }
                    nc -= r.cols() as i64;
                }
                _ => {}
            }
            if nr < MAX_ROWS as i64 && nc < MAX_COLS as i64 {
                cells.insert((nr as u32, nc as u32), cell);
            }
        }
        sheet.cells = cells;
        shift_sheet_ranges(sheet, &shift);
    }
    shift_all(wb, &shift);
    Ok(())
}

// ───────────────────────── validation

fn eval_text(wb: &Workbook, si: usize, r: u32, c: u32, text: &str) -> V {
    let body = text.strip_prefix('=').unwrap_or(text);
    match formula::parse(body) {
        Ok(e) => {
            let ctx = Ctx::new(&wb.doc, &wb.styles, si, r, c, wb.now(), wb.seed);
            ctx.deref(ctx.eval(&e))
        }
        Err(_) => V::Str(text.to_string()),
    }
}

/// A rule bound: "10", "=A1", "2026-01-01".
fn bound(wb: &Workbook, si: usize, r: u32, c: u32, text: &str) -> Option<f64> {
    if text.starts_with('=') {
        return crate::eval::to_num(&eval_text(wb, si, r, c, text)).ok();
    }
    numfmt::parse_number_text(text, wb.this_year()).map(|p| p.0)
}

fn op_holds(op: &str, x: f64, a: Option<f64>, b: Option<f64>) -> bool {
    let a = a.unwrap_or(0.0);
    match op {
        "between" => x >= a.min(b.unwrap_or(a)) && x <= a.max(b.unwrap_or(a)),
        "notBetween" => x < a.min(b.unwrap_or(a)) || x > a.max(b.unwrap_or(a)),
        "equal" => x == a,
        "notEqual" => x != a,
        "greater" | "greaterThan" => x > a,
        "less" | "lessThan" => x < a,
        "greaterOrEqual" | "greaterThanOrEqual" => x >= a,
        "lessOrEqual" | "lessThanOrEqual" => x <= a,
        _ => true,
    }
}

/// The list items of a list validation (literal list or a range in values[0]).
pub fn validation_items(wb: &Workbook, si: usize, v: &Validation) -> Vec<String> {
    if !v.list.is_empty() {
        return v.list.clone();
    }
    let Some(src) = v.values.first() else { return Vec::new() };
    if src.starts_with('=') || Rect::parse(src).is_some() {
        let text = if src.starts_with('=') { src.clone() } else { format!("={src}") };
        match eval_text(wb, si, v.range.r1, v.range.c1, &text) {
            V::Arr(a) => a.data.iter().filter(|x| !x.is_empty()).map(|x| crate::eval::to_str(x).unwrap_or_default()).collect(),
            V::Empty => Vec::new(),
            x => vec![crate::eval::to_str(&x).unwrap_or_default()],
        }
    } else {
        src.split(',').map(|s| s.trim().to_string()).collect()
    }
}

/// Checks typed input against the validation rules covering a cell.
fn validate(wb: &Workbook, si: usize, r: u32, c: u32, input: &str) -> Res<()> {
    let sheet = &wb.doc.sheets[si];
    for v in &sheet.validation {
        if !v.range.contains(r, c) {
            continue;
        }
        if input.is_empty() {
            if v.allow_blank {
                continue;
            }
            return Err(invalid(v));
        }
        if input.starts_with('=') {
            continue;
        }
        let parsed = numfmt::parse_input(input, wb.this_year());
        let number = match &parsed {
            numfmt::Parsed::Num(n, _) => Some(*n),
            _ => None,
        };
        let op = v.op.as_deref().unwrap_or("between");
        let a = v.values.first().and_then(|t| bound(wb, si, r, c, t));
        let b = v.values.get(1).and_then(|t| bound(wb, si, r, c, t));
        let ok = match v.kind.as_str() {
            "list" => {
                let items = validation_items(wb, si, v);
                items.iter().any(|i| i.to_lowercase() == input.trim().to_lowercase())
            }
            "whole" => number.is_some_and(|x| x.fract() == 0.0 && op_holds(op, x, a, b)),
            "decimal" | "date" | "time" => number.is_some_and(|x| op_holds(op, x, a, b)),
            "textLength" => op_holds(op, input.chars().count() as f64, a, b),
            "custom" => match v.values.first() {
                Some(f) => {
                    // The formula is written for the top-left cell of the range.
                    let body = f.strip_prefix('=').unwrap_or(f);
                    match formula::parse(body) {
                        Ok(mut e) => {
                            offset_relative(&mut e, r as i64 - v.range.r1 as i64, c as i64 - v.range.c1 as i64);
                            // Evaluate as if the input were already there.
                            let mut probe = wb.doc.clone();
                            let year = wb.this_year();
                            let val = match numfmt::parse_input(input, year) {
                                numfmt::Parsed::Num(n, _) => Value::Num(n),
                                numfmt::Parsed::Bool(b) => Value::Bool(b),
                                numfmt::Parsed::Err(e) => Value::Err(e),
                                numfmt::Parsed::Text(t) => Value::Str(t),
                            };
                            probe.sheet_mut(si).cell_mut(r, c).value = val;
                            let ctx = Ctx::new(&probe, &wb.styles, si, r, c, wb.now(), wb.seed);
                            matches!(crate::eval::to_bool(&ctx.scalar(&e)), Ok(true))
                        }
                        Err(_) => true,
                    }
                }
                None => true,
            },
            _ => true,
        };
        if !ok {
            return Err(invalid(v));
        }
    }
    Ok(())
}

fn invalid(v: &Validation) -> String {
    if v.error.is_empty() {
        "invalid: the value does not match the data validation rule".into()
    } else {
        format!("invalid: {}", v.error)
    }
}

// ───────────────────────── styles

pub(crate) fn restyle(wb: &mut Workbook, si: usize, ranges: &[Rect], f: &dyn Fn(&Style, u32, u32, &Rect) -> Style) -> Vec<Key> {
    let mut changed = Vec::new();
    let mut cache: HashMap<(u32, u8), u32> = HashMap::new();
    for r in ranges {
        let r = clip_to_used(&wb.doc.sheets[si], *r);
        for rr in r.r1..=r.r2 {
            for cc in r.c1..=r.c2 {
                let old = wb.doc.sheets[si].get(rr, cc).map(|c| c.style).unwrap_or(0);
                // The edge position decides border presets; cache per (style, position class).
                let pos = (u8::from(rr == r.r1)) | (u8::from(rr == r.r2) << 1) | (u8::from(cc == r.c1) << 2) | (u8::from(cc == r.c2) << 3);
                let new = match cache.get(&(old, pos)) {
                    Some(&n) => n,
                    None => {
                        let st = f(wb.styles.get(old), rr, cc, &r);
                        let n = wb.styles.add(st);
                        cache.insert((old, pos), n);
                        n
                    }
                };
                if new != old {
                    let sheet = wb.doc.sheet_mut(si);
                    sheet.cell_mut(rr, cc).style = new;
                    sheet.tidy(rr, cc);
                    changed.push((si, rr, cc));
                }
            }
        }
    }
    changed
}

fn border_preset(st: &Style, preset: &str, side: &BorderSide, r: u32, c: u32, rect: &Rect) -> Style {
    let mut s = st.clone();
    let mut b = s.border.clone().unwrap_or_default();
    let sd = Some(side.clone());
    let (top, bottom, left, right) = (r == rect.r1, r == rect.r2, c == rect.c1, c == rect.c2);
    match preset {
        "all" => {
            b.top = sd.clone();
            b.bottom = sd.clone();
            b.left = sd.clone();
            b.right = sd;
        }
        "outside" | "thickOutside" => {
            let sd = if preset == "thickOutside" { Some(BorderSide { style: "thick".into(), color: side.color.clone() }) } else { sd };
            if top {
                b.top = sd.clone();
            }
            if bottom {
                b.bottom = sd.clone();
            }
            if left {
                b.left = sd.clone();
            }
            if right {
                b.right = sd;
            }
        }
        "inside" => {
            if !top {
                b.top = sd.clone();
            }
            if !bottom {
                b.bottom = sd.clone();
            }
            if !left {
                b.left = sd.clone();
            }
            if !right {
                b.right = sd;
            }
        }
        "top" => {
            if top {
                b.top = sd;
            }
        }
        "bottom" => {
            if bottom {
                b.bottom = sd;
            }
        }
        "left" => {
            if left {
                b.left = sd;
            }
        }
        "right" => {
            if right {
                b.right = sd;
            }
        }
        "doubleBottom" => {
            if bottom {
                b.bottom = Some(BorderSide { style: "double".into(), color: side.color.clone() });
            }
        }
        "none" => b = Borders::default(),
        _ => {}
    }
    s.border = if b.is_empty() { None } else { Some(b) };
    s
}

// ───────────────────────── sort / filter

/// Sort key comparison: blanks last; numbers < text < logicals; optional custom order.
fn key_cmp(a: &Value, b: &Value, asc: bool, case: bool, custom: &[String]) -> Ordering {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        _ => {}
    }
    let c = if !custom.is_empty() {
        let pos = |v: &Value| custom.iter().position(|x| x.to_lowercase() == v.plain_text().to_lowercase()).unwrap_or(usize::MAX);
        pos(a).cmp(&pos(b)).then_with(|| compare(&V::from_value(a), &V::from_value(b)))
    } else if case {
        match (a, b) {
            (Value::Str(x), Value::Str(y)) => x.to_lowercase().cmp(&y.to_lowercase()).then_with(|| y.cmp(x)),
            _ => compare(&V::from_value(a), &V::from_value(b)),
        }
    } else {
        compare(&V::from_value(a), &V::from_value(b))
    };
    if asc {
        c
    } else {
        c.reverse()
    }
}

/// Rearranges whole rows of a rectangle; formulas move like copies.
fn reorder_rows(wb: &mut Workbook, si: usize, rect: Rect, order: &[u32]) -> Vec<Key> {
    let sheet = wb.doc.sheet_mut(si);
    let mut taken: HashMap<u32, Vec<(u32, Cell)>> = HashMap::new();
    for &r in order {
        let cells: Vec<(u32, Cell)> = (rect.c1..=rect.c2).filter_map(|c| sheet.cells.remove(&(r, c)).map(|cell| (c, cell))).collect();
        taken.insert(r, cells);
    }
    let mut changed = Vec::new();
    for (i, &src) in order.iter().enumerate() {
        let dst = rect.r1 + i as u32;
        for (c, mut cell) in taken.remove(&src).unwrap_or_default() {
            if dst != src {
                if let Some(f) = &cell.formula {
                    let mut e = (**f).clone();
                    if offset_relative(&mut e, dst as i64 - src as i64, 0) {
                        cell.input = format!("={}", formula::print(&e));
                        cell.formula = Some(Arc::new(e));
                    }
                }
            }
            sheet.cells.insert((dst, c), cell);
        }
        for c in rect.c1..=rect.c2 {
            changed.push((si, dst, c));
        }
    }
    changed
}

fn sort(wb: &mut Workbook, si: usize, op: &Json) -> Res<Vec<Key>> {
    let rect = clip_to_used(&wb.doc.sheets[si], rect(op, "range")?);
    let header = op.get("header").and_then(|v| v.as_bool()).unwrap_or(false);
    let case = op.get("caseSensitive").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut keys: Vec<(u32, bool, Vec<String>)> = Vec::new();
    for k in op.get("keys").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
        let mut col = num(&k, "col").unwrap_or(0.0) as u32;
        if col < rect.c1 && rect.c1 + col <= rect.c2 {
            col += rect.c1;
        }
        let asc = k.get("asc").and_then(|v| v.as_bool()).unwrap_or(true);
        let custom: Vec<String> = k.get("custom").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
        keys.push((col, asc, custom));
    }
    if keys.is_empty() {
        keys.push((rect.c1, true, Vec::new()));
    }
    let body = Rect::new(rect.r1 + u32::from(header), rect.c1, rect.r2, rect.c2);
    if body.r1 > body.r2 {
        return Ok(Vec::new());
    }
    strip_spills(wb.doc.sheet_mut(si));
    let sheet = &wb.doc.sheets[si];
    let mut rows: Vec<u32> = (body.r1..=body.r2).collect();
    rows.sort_by(|&a, &b| {
        for (col, asc, custom) in &keys {
            let o = key_cmp(sheet.value(a, *col), sheet.value(b, *col), *asc, case, custom);
            if o != Ordering::Equal {
                return o;
            }
        }
        Ordering::Equal
    });
    Ok(reorder_rows(wb, si, body, &rows))
}

/// One filter criterion against a cell.
pub(crate) fn criterion_holds(crit: &Json, v: &Value, display: &str) -> bool {
    if let Some(vals) = crit.get("values").and_then(|x| x.as_array()) {
        let d = display.to_lowercase();
        return vals.iter().any(|x| match x {
            Json::String(s) => s.to_lowercase() == d,
            Json::Number(n) => v.as_num() == n.as_f64(),
            Json::Null => display.is_empty(),
            Json::Bool(b) => *v == Value::Bool(*b),
            _ => false,
        });
    }
    let one = |op: &str, target: &Json| -> bool {
        let tnum = target.as_f64().or_else(|| target.as_str().and_then(|s| numfmt::parse_number_text(s, 2000).map(|p| p.0)));
        let ttxt = target.as_str().map(|s| s.to_lowercase()).unwrap_or_else(|| target.to_string());
        let dl = display.to_lowercase();
        match op {
            "contains" => dl.contains(&ttxt),
            "notContains" => !dl.contains(&ttxt),
            "beginsWith" => dl.starts_with(&ttxt),
            "endsWith" => dl.ends_with(&ttxt),
            "blank" => display.is_empty(),
            "notBlank" => !display.is_empty(),
            _ => {
                let ord = match (v.as_num(), tnum) {
                    (Some(x), Some(y)) => x.partial_cmp(&y),
                    (None, Some(_)) => {
                        return op == "<>" || op == "!=" || op == "notEqual";
                    }
                    _ => Some(dl.cmp(&ttxt)),
                };
                let Some(o) = ord else { return false };
                match op {
                    ">" | "greater" => o == Ordering::Greater,
                    "<" | "less" => o == Ordering::Less,
                    ">=" | "greaterOrEqual" => o != Ordering::Less,
                    "<=" | "lessOrEqual" => o != Ordering::Greater,
                    "=" | "equal" => o == Ordering::Equal,
                    "<>" | "!=" | "notEqual" => o != Ordering::Equal,
                    _ => true,
                }
            }
        }
    };
    let Some(op) = crit.get("op").and_then(|x| x.as_str()) else { return true };
    let first = one(op, crit.get("value").unwrap_or(&Json::Null));
    match crit.get("op2").and_then(|x| x.as_str()) {
        Some(op2) => {
            let second = one(op2, crit.get("value2").unwrap_or(&Json::Null));
            if crit.get("or").and_then(|x| x.as_bool()).unwrap_or(false) {
                first || second
            } else {
                first && second
            }
        }
        None => first,
    }
}

/// Rows a sheet's filter hides.
pub fn filtered_rows(sheet: &Sheet, styles: &Styles) -> BTreeSet<u32> {
    let mut out: BTreeSet<u32> = crate::tables::filtered_rows(sheet, styles).into_iter().collect();
    let Some(f) = &sheet.filter else { return out };
    if f.columns.is_empty() {
        return out;
    }
    let range = clip_to_used(sheet, f.range);
    let cols: Vec<(u32, &Json)> = f.columns.iter().filter_map(|(k, v)| k.parse::<u32>().ok().map(|c| (c, v))).collect();
    for r in range.r1 + 1..=range.r2.max(range.r1) {
        if r == range.r1 {
            continue;
        }
        for (c, crit) in &cols {
            let v = sheet.value(r, *c);
            let d = sheet.get(r, *c).map(|cell| numfmt::format(&cell.value, styles.num_fmt(cell.style)).text).unwrap_or_default();
            if !criterion_holds(crit, v, &d) {
                out.insert(r);
                break;
            }
        }
    }
    out
}

// ───────────────────────── fill

const DAYS_EN: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS_EN: [&str; 12] =
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS_KO: [&str; 7] = ["일", "월", "화", "수", "목", "금", "토"];

/// A named cyclic list item: (list id, index, list length, render).
fn list_item(s: &str) -> Option<(u8, i64, i64)> {
    let t = s.trim();
    let lower = t.to_lowercase();
    for (i, d) in DAYS_EN.iter().enumerate() {
        if lower == d.to_lowercase() {
            return Some((0, i as i64, 7));
        }
        if lower == d[..3].to_lowercase() {
            return Some((1, i as i64, 7));
        }
    }
    for (i, m) in MONTHS_EN.iter().enumerate() {
        if lower == m.to_lowercase() {
            return Some((2, i as i64, 12));
        }
        if lower == m[..3].to_lowercase() {
            return Some((3, i as i64, 12));
        }
    }
    for (i, d) in DAYS_KO.iter().enumerate() {
        if t == *d {
            return Some((4, i as i64, 7));
        }
        if t == format!("{d}요일") {
            return Some((5, i as i64, 7));
        }
    }
    if let Some(n) = t.strip_suffix('월').and_then(|x| x.parse::<i64>().ok()) {
        if (1..=12).contains(&n) {
            return Some((6, n - 1, 12));
        }
    }
    if let Some(n) = t.strip_suffix("분기").and_then(|x| x.parse::<i64>().ok()) {
        if (1..=4).contains(&n) {
            return Some((7, n - 1, 4));
        }
    }
    if let Some(n) = t.strip_prefix('Q').or_else(|| t.strip_prefix('q')).and_then(|x| x.parse::<i64>().ok()) {
        if (1..=4).contains(&n) {
            return Some((8, n - 1, 4));
        }
    }
    None
}

fn render_item(list: u8, i: i64, like: &str) -> String {
    let caps = |s: &str| -> String {
        if like.chars().all(|c| !c.is_alphabetic() || c.is_uppercase()) && like.chars().any(|c| c.is_alphabetic()) {
            s.to_uppercase()
        } else if like.chars().next().is_some_and(|c| c.is_lowercase()) {
            s.to_lowercase()
        } else {
            s.to_string()
        }
    };
    match list {
        0 => caps(DAYS_EN[i as usize]),
        1 => caps(&DAYS_EN[i as usize][..3]),
        2 => caps(MONTHS_EN[i as usize]),
        3 => caps(&MONTHS_EN[i as usize][..3]),
        4 => DAYS_KO[i as usize].to_string(),
        5 => format!("{}요일", DAYS_KO[i as usize]),
        6 => format!("{}월", i + 1),
        7 => format!("{}분기", i + 1),
        _ => format!("{}{}", if like.starts_with('q') { 'q' } else { 'Q' }, i + 1),
    }
}

/// "Item 3" → ("Item ", 3, "") — text with a number at the end (or start).
fn numbered(s: &str) -> Option<(String, i64, String, usize)> {
    let chars: Vec<char> = s.chars().collect();
    let end = chars.iter().rposition(|c| c.is_ascii_digit())?;
    let mut start = end;
    while start > 0 && chars[start - 1].is_ascii_digit() {
        start -= 1;
    }
    let digits: String = chars[start..=end].iter().collect();
    let n: i64 = digits.parse().ok()?;
    let prefix: String = chars[..start].iter().collect();
    let suffix: String = chars[end + 1..].iter().collect();
    if prefix.is_empty() && suffix.is_empty() {
        return None;
    }
    Some((prefix, n, suffix, digits.len()))
}

/// The series continuation for one line of source cells: the k-th new item (k ≥ 0 after the source).
enum Series {
    Linear(f64, f64),
    Copy,
    List(u8, i64, i64, String),
    Numbered(String, i64, i64, String, usize),
    /// A user list: items, index of the last source item, step.
    User(Vec<String>, i64, i64),
}

fn detect_series(cells: &[Option<Cell>], fmt: &[&str]) -> Series {
    let n = cells.len();
    let vals: Vec<Option<&Cell>> = cells.iter().map(|c| c.as_ref()).collect();
    if vals.iter().any(|c| c.is_none_or(|c| c.formula.is_some() || c.input.is_empty())) {
        return Series::Copy;
    }
    let nums: Vec<Option<f64>> = vals.iter().map(|c| c.unwrap().value.as_num()).collect();
    if nums.iter().all(|x| x.is_some()) {
        let xs: Vec<f64> = nums.iter().map(|x| x.unwrap()).collect();
        if n == 1 {
            // A lone date continues by days; a lone number is copied.
            return if numfmt::is_date_format(fmt[0]) { Series::Linear(xs[0], 1.0) } else { Series::Copy };
        }
        // Least-squares line through the source.
        let mean_x = (n as f64 - 1.0) / 2.0;
        let mean_y = xs.iter().sum::<f64>() / n as f64;
        let mut sxy = 0.0;
        let mut sxx = 0.0;
        for (i, y) in xs.iter().enumerate() {
            sxy += (i as f64 - mean_x) * (y - mean_y);
            sxx += (i as f64 - mean_x).powi(2);
        }
        let b = if sxx == 0.0 { 0.0 } else { sxy / sxx };
        let a = mean_y - b * mean_x;
        // Continue from the fitted line at index n.
        return Series::Linear(a + b * (n as f64 - 1.0), b);
    }
    let texts: Vec<String> = vals.iter().map(|c| c.unwrap().value.plain_text()).collect();
    if let Some((items, last, step)) = crate::anaops::user_series(&texts) {
        return Series::User(items, last, step);
    }
    if let Some(items) = texts.iter().map(|t| list_item(t)).collect::<Option<Vec<_>>>() {
        let list = items[0].0;
        if items.iter().all(|x| x.0 == list) {
            let step = if n > 1 { (items[1].1 - items[0].1).rem_euclid(items[0].2) } else { 1 };
            let step = if step == 0 { 1 } else { step };
            return Series::List(list, items[n - 1].1, step, texts[0].clone());
        }
    }
    if let Some(parts) = texts.iter().map(|t| numbered(t)).collect::<Option<Vec<_>>>() {
        let (p, _, s, w) = parts[0].clone();
        if parts.iter().all(|x| x.0 == p && x.2 == s) {
            let step = if n > 1 { parts[1].1 - parts[0].1 } else { 1 };
            return Series::Numbered(p, parts[n - 1].1, step, s, w);
        }
    }
    Series::Copy
}

fn fill(wb: &mut Workbook, si: usize, from: Rect, to: Rect) -> Res<Vec<Key>> {
    // Direction and the cells to produce.
    let (down, up, right, left) = (to.r2 > from.r2, to.r1 < from.r1, to.c2 > from.c2, to.c1 < from.c1);
    let vertical = down || up;
    if !(down || up || right || left) {
        return Ok(Vec::new());
    }
    let src: Vec<Vec<Option<Cell>>> = {
        let sheet = &wb.doc.sheets[si];
        (from.r1..=from.r2).map(|r| (from.c1..=from.c2).map(|c| sheet.get(r, c).filter(|x| x.spill_from.is_none()).cloned()).collect()).collect()
    };
    let lines = if vertical { from.cols() } else { from.rows() };
    let len = if vertical { from.rows() } else { from.cols() } as i64;
    let mut changed = Vec::new();
    for line in 0..lines {
        let cells: Vec<Option<Cell>> = (0..len as u32)
            .map(|k| if vertical { src[k as usize][line as usize].clone() } else { src[line as usize][k as usize].clone() })
            .collect();
        let fmts: Vec<String> = cells.iter().map(|c| wb.styles.num_fmt(c.as_ref().map_or(0, |c| c.style)).to_string()).collect();
        let fmt_refs: Vec<&str> = fmts.iter().map(|s| s.as_str()).collect();
        let series = detect_series(&cells, &fmt_refs);
        // Target positions: (k from the source end; negative going backward).
        let targets: Vec<(i64, u32, u32)> = if vertical {
            let c = from.c1 + line;
            if down {
                (from.r2 + 1..=to.r2).map(|r| ((r - from.r2) as i64, r, c)).collect()
            } else {
                (to.r1..from.r1).rev().map(|r| (-((from.r1 - r) as i64), r, c)).collect()
            }
        } else {
            let r = from.r1 + line;
            if right {
                (from.c2 + 1..=to.c2).map(|c| ((c - from.c2) as i64, r, c)).collect()
            } else {
                (to.c1..from.c1).rev().map(|c| (-((from.c1 - c) as i64), r, c)).collect()
            }
        };
        for (k, r, c) in targets {
            // Source cell cycled for copies / styles.
            let idx = if k > 0 { (k - 1).rem_euclid(len) } else { (len + k).rem_euclid(len) };
            let src_cell = cells[idx as usize].clone();
            let (sr, sc) = if vertical { (from.r1 + idx as u32, c) } else { (r, from.c1 + idx as u32) };
            let style = src_cell.as_ref().map_or(0, |x| x.style);
            let input: String = match (&series, &src_cell) {
                (_, None) => String::new(),
                (_, Some(cell)) if cell.formula.is_some() => {
                    let mut e = (**cell.formula.as_ref().unwrap()).clone();
                    offset_relative(&mut e, r as i64 - sr as i64, c as i64 - sc as i64);
                    format!("={}", formula::print(&e))
                }
                (Series::Linear(last, step), _) => {
                    let steps = if k > 0 { k as f64 } else { k as f64 - (len as f64 - 1.0) };
                    let v = crate::value::round15(last + step * steps);
                    let f = wb.styles.num_fmt(style).to_string();
                    crate::io::input_for_value(&Value::Num(v), &f)
                }
                (Series::List(list, last, step, like), _) => {
                    let steps = if k > 0 { k } else { k - (len - 1) };
                    let n = match list_item(like) {
                        Some((_, _, size)) => size,
                        None => 7,
                    };
                    render_item(*list, (last + step * steps).rem_euclid(n), like)
                }
                (Series::Numbered(p, last, step, s, w), _) => {
                    let steps = if k > 0 { k } else { k - (len - 1) };
                    let v = last + step * steps;
                    let digits = if v < 0 { v.to_string() } else { format!("{:0w$}", v, w = if p.is_empty() { 1 } else { *w }) };
                    format!("{p}{digits}{s}")
                }
                (Series::User(items, last, step), _) => {
                    let steps = if k > 0 { k } else { k - (len - 1) };
                    items[(last + step * steps).rem_euclid(items.len() as i64) as usize].clone()
                }
                (Series::Copy, Some(cell)) => cell.input.clone(),
            };
            write_input(wb, si, r, c, &input)?;
            let sheet = wb.doc.sheet_mut(si);
            if style != 0 || sheet.get(r, c).is_some() {
                sheet.cell_mut(r, c).style = style;
                sheet.tidy(r, c);
            }
            changed.push((si, r, c));
        }
    }
    Ok(changed)
}

/// Puts input without implied formats taking over an explicit style (used by fill / copy).
fn write_input(wb: &mut Workbook, si: usize, r: u32, c: u32, input: &str) -> Res<()> {
    let keep = wb.doc.sheets[si].get(r, c).map(|x| x.style);
    wb.set_input(si, r, c, input)?;
    if let Some(s) = keep {
        if let Some(cell) = wb.doc.sheet_mut(si).cells.get_mut(&(r, c)) {
            if cell.style != s && wb.styles.num_fmt(s) != "General" {
                cell.style = s;
            }
        }
    }
    Ok(())
}

// ───────────────────────── copy / paste

fn copy(wb: &mut Workbook, si: usize, op: &Json) -> Res<(Vec<Key>, bool)> {
    let from = clip_to_used(&wb.doc.sheets[si], rect(op, "from")?);
    let to_sheet = num(op, "toSheet").map(|v| v as usize).unwrap_or(si);
    if to_sheet >= wb.doc.sheets.len() {
        return Err("no target sheet".into());
    }
    let to = op.get("to").ok_or("missing to")?;
    let tr = u(to, "r")?;
    let tc = u(to, "c")?;
    let what = text(op, "what").unwrap_or("all");
    let transpose = op.get("transpose").and_then(|v| v.as_bool()).unwrap_or(false);
    let cut = op.get("cut").and_then(|v| v.as_bool()).unwrap_or(false);
    let skip_blanks = op.get("skipBlanks").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut structural = false;
    if what == "widths" {
        let widths: Vec<(u32, Option<f64>)> = (from.c1..=from.c2).map(|c| (c, wb.doc.sheets[si].col_widths.get(&c).copied())).collect();
        let sheet = wb.doc.sheet_mut(to_sheet);
        for (c, w) in widths {
            let dc = tc + (c - from.c1);
            match w {
                Some(w) => sheet.col_widths.insert(dc, w),
                None => sheet.col_widths.remove(&dc),
            };
        }
        return Ok((Vec::new(), true));
    }
    // Snapshot the source.
    let src: Vec<(u32, u32, Option<Cell>, String)> = {
        let sheet = &wb.doc.sheets[si];
        let mut v = Vec::new();
        for r in from.r1..=from.r2 {
            for c in from.c1..=from.c2 {
                let cell = sheet.get(r, c).cloned();
                let d = cell.as_ref().map(|x| numfmt::format(&x.value, wb.styles.num_fmt(x.style)).text).unwrap_or_default();
                v.push((r, c, cell, d));
            }
        }
        v
    };
    let dest = |r: u32, c: u32| -> (u32, u32) {
        let (dr, dc) = (r - from.r1, c - from.c1);
        if transpose {
            (tr + dc, tc + dr)
        } else {
            (tr + dr, tc + dc)
        }
    };
    let (lr, lc) = dest(from.r2, from.c2);
    if lr >= MAX_ROWS || lc >= MAX_COLS {
        return Err("the paste area runs off the sheet".into());
    }
    // A cut moves cells: clear the source first, then adjust references into it.
    if cut {
        let sheet = wb.doc.sheet_mut(si);
        for (r, c, cell, _) in &src {
            if cell.is_some() {
                sheet.cells.remove(&(*r, *c));
            }
        }
    }
    let mut changed = Vec::new();
    for (r, c, cell, _display) in &src {
        let (dr, dc) = dest(*r, *c);
        let Some(cell) = cell else {
            if !skip_blanks && (what == "all" || what == "formulas" || what == "values")
                && wb.doc.sheets[to_sheet].get(dr, dc).is_some() {
                    if what == "all" {
                        wb.doc.sheet_mut(to_sheet).cells.remove(&(dr, dc));
                    } else {
                        wb.set_input(to_sheet, dr, dc, "")?;
                    }
                    changed.push((to_sheet, dr, dc));
                }
            continue;
        };
        if skip_blanks && !cell.has_content() {
            continue;
        }
        let input = if cell.spill_from.is_some() || what == "values" {
            crate::io::input_for_value(&cell.value, wb.styles.num_fmt(cell.style))
        } else if let Some(f) = &cell.formula {
            let mut e = (**f).clone();
            if !cut {
                offset_relative(&mut e, dr as i64 - *r as i64, dc as i64 - *c as i64);
            }
            format!("={}", formula::print(&e))
        } else {
            cell.input.clone()
        };
        match what {
            "formats" => {
                wb.doc.sheet_mut(to_sheet).cell_mut(dr, dc).style = cell.style;
                wb.doc.sheet_mut(to_sheet).tidy(dr, dc);
            }
            "values" | "formulas" => {
                write_input(wb, to_sheet, dr, dc, &input)?;
                if what == "values" && cell.style != 0 && numfmt::is_date_format(wb.styles.num_fmt(cell.style)) {
                    // Values keep their number format so dates stay dates.
                    let fmt = wb.styles.num_fmt(cell.style).to_string();
                    let base = wb.doc.sheets[to_sheet].get(dr, dc).map_or(0, |x| x.style);
                    let mut st = wb.styles.get(base).clone();
                    st.num_fmt = Some(fmt);
                    let i = wb.styles.add(st);
                    wb.doc.sheet_mut(to_sheet).cell_mut(dr, dc).style = i;
                }
            }
            _ => {
                write_input(wb, to_sheet, dr, dc, &input)?;
                let mut style = cell.style;
                if what == "noBorders" {
                    let mut st = wb.styles.get(style).clone();
                    st.border = None;
                    style = wb.styles.add(st);
                }
                let sheet = wb.doc.sheet_mut(to_sheet);
                let dcell = sheet.cell_mut(dr, dc);
                dcell.style = style;
                dcell.note = cell.note.clone();
                dcell.link = cell.link.clone();
                sheet.tidy(dr, dc);
            }
        }
        changed.push((to_sheet, dr, dc));
    }
    if cut {
        let shift = Shift::Move {
            sheet: wb.doc.sheets[si].name.clone(),
            rect: from,
            to_sheet: wb.doc.sheets[to_sheet].name.clone(),
            dr: tr as i64 - from.r1 as i64,
            dc: tc as i64 - from.c1 as i64,
        };
        shift_all(wb, &shift);
        for (r, c, _, _) in &src {
            changed.push((si, *r, *c));
        }
        structural = true;
    }
    Ok((changed, structural))
}

// ───────────────────────── sheets and names

fn valid_sheet_name(wb: &Workbook, name: &str, except: Option<usize>) -> Res<()> {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > 31 || n.contains(['[', ']', ':', '*', '?', '/', '\\']) || n.starts_with('\'') || n.ends_with('\'') {
        return Err(format!("bad sheet name: {name}"));
    }
    if let Some(i) = wb.doc.sheet_index(n) {
        if Some(i) != except {
            return Err(format!("a sheet named {name} already exists"));
        }
    }
    Ok(())
}

fn unique_sheet_name(wb: &Workbook, base: &str) -> String {
    if wb.doc.sheet_index(base).is_none() {
        return base.to_string();
    }
    for i in 2.. {
        let n = format!("{base} ({i})");
        if wb.doc.sheet_index(&n).is_none() {
            return n;
        }
    }
    unreachable!()
}

fn new_sheet_name(wb: &Workbook) -> String {
    for i in 1.. {
        let n = crate::workbook::default_sheet_name(&wb.lang, i);
        if wb.doc.sheet_index(&n).is_none() {
            return n;
        }
    }
    unreachable!()
}

fn valid_defined_name(name: &str) -> Res<()> {
    let ok = !name.is_empty()
        && name.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_' || c == '\\')
        && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.' || c == '\\')
        && crate::addr::parse_cell(name).is_none()
        && !name.eq_ignore_ascii_case("TRUE")
        && !name.eq_ignore_ascii_case("FALSE")
        && !(name.len() <= 3 && crate::addr::col_index(name).is_some() && name.len() == 1 && "RrCc".contains(name));
    if ok {
        Ok(())
    } else {
        Err(format!("bad name: {name}"))
    }
}

/// Registers a conditional-format style so the cell's `cf` can point at it.
pub fn register_rule_style(styles: &mut Styles, rule: &Rule) {
    if let Some(s) = &rule.style {
        styles.add(s.clone());
    }
}

// ───────────────────────── text tools

fn remove_duplicates(wb: &mut Workbook, si: usize, op: &Json) -> Res<(Vec<Key>, usize)> {
    let rect = clip_to_used(&wb.doc.sheets[si], rect(op, "range")?);
    let header = op.get("header").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut cols: Vec<u32> = op.get("cols").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).map(|x| x as u32).collect()).unwrap_or_default();
    for c in &mut cols {
        if *c < rect.c1 && rect.c1 + *c <= rect.c2 {
            *c += rect.c1;
        }
    }
    if cols.is_empty() {
        cols = (rect.c1..=rect.c2).collect();
    }
    let body = Rect::new(rect.r1 + u32::from(header), rect.c1, rect.r2, rect.c2);
    if body.r1 > body.r2 {
        return Ok((Vec::new(), 0));
    }
    strip_spills(wb.doc.sheet_mut(si));
    let sheet = &wb.doc.sheets[si];
    let mut seen: Vec<Vec<Value>> = Vec::new();
    let mut keep = Vec::new();
    let mut removed = 0;
    for r in body.r1..=body.r2 {
        let key: Vec<Value> = cols.iter().map(|c| sheet.value(r, *c).clone()).collect();
        let dup = seen.iter().any(|k| k.iter().zip(&key).all(|(a, b)| crate::eval::equal(&V::from_value(a), &V::from_value(b))));
        if dup {
            removed += 1;
        } else {
            seen.push(key);
            keep.push(r);
        }
    }
    if removed == 0 {
        return Ok((Vec::new(), 0));
    }
    let mut changed = reorder_rows(wb, si, Rect::new(body.r1, body.c1, body.r1 + keep.len() as u32 - 1, body.c2), &keep);
    // Clear what is left at the bottom.
    let sheet = wb.doc.sheet_mut(si);
    for r in body.r1 + keep.len() as u32..=body.r2 {
        for c in body.c1..=body.c2 {
            sheet.cells.remove(&(r, c));
            changed.push((si, r, c));
        }
    }
    Ok((changed, removed))
}

fn text_to_columns(wb: &mut Workbook, si: usize, op: &Json) -> Res<Vec<Key>> {
    let rect = clip_to_used(&wb.doc.sheets[si], rect(op, "range")?);
    let delim = text(op, "delimiter").unwrap_or(",");
    let delim = match delim {
        "tab" => "\t",
        "comma" => ",",
        "semicolon" => ";",
        "space" => " ",
        d => d,
    };
    let mut changed = Vec::new();
    for r in rect.r1..=rect.r2 {
        let t = wb.doc.sheets[si].get(r, rect.c1).filter(|c| c.formula.is_none()).map(|c| c.value.plain_text()).unwrap_or_default();
        if t.is_empty() || delim.is_empty() {
            continue;
        }
        for (k, part) in t.split(delim).enumerate() {
            let c = rect.c1 + k as u32;
            if c >= MAX_COLS {
                break;
            }
            wb.set_input(si, r, c, part.trim())?;
            changed.push((si, r, c));
        }
    }
    Ok(changed)
}

/// Approximate text width in px for auto-fit.
/// A generous estimate of how wide `s` draws at `size` pt (11 pt ≈ 14.7 px): wide enough that a fitted
/// number never turns into ####.
fn text_px(s: &str, size: f64) -> f64 {
    let scale = size / 11.0;
    let px = |c: char| match c {
        c if (c as u32) > 0x2E80 => 15.0,
        c if c.is_ascii_uppercase() || c == 'm' || c == 'w' || c == 'W' || c == '₩' || c == '%' => 10.0,
        ' ' | '.' | ',' | ':' | ';' | '\'' | '!' | '|' | 'i' | 'l' | 'j' => 4.5,
        _ => 8.4,
    };
    s.lines().map(|l| l.chars().map(px).sum::<f64>()).fold(0.0, f64::max) * scale
}

fn auto_fit(wb: &mut Workbook, si: usize, op: &Json) {
    let cols: Vec<u32> = op.get("cols").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).map(|x| x as u32).collect()).unwrap_or_default();
    let rows: Vec<u32> = op.get("rows").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).map(|x| x as u32).collect()).unwrap_or_default();
    let mut widths: HashMap<u32, f64> = HashMap::new();
    let mut heights: HashMap<u32, f64> = HashMap::new();
    {
        let sheet = &wb.doc.sheets[si];
        for (&(r, c), cell) in &sheet.cells {
            let st = wb.styles.get(cell.style);
            let size = st.size.unwrap_or(11.0);
            let d = numfmt::format(&cell.value, wb.styles.num_fmt(cell.style)).text;
            if cols.contains(&c) && sheet.merge_at(r, c).is_none() {
                let bold = if st.bold == Some(true) { 1.08 } else { 1.0 };
                let w = text_px(&d, size) * bold + 14.0;
                let e = widths.entry(c).or_insert(0.0);
                *e = e.max(w);
            }
            if rows.contains(&r) {
                let lines = if st.wrap == Some(true) {
                    let w = sheet.col_width(c).max(1.0);
                    (text_px(&d, size) / (w - 6.0).max(1.0)).ceil().max(d.lines().count() as f64)
                } else {
                    d.lines().count().max(1) as f64
                };
                let h = lines * size * 1.4 + 6.0;
                let e = heights.entry(r).or_insert(0.0);
                *e = e.max(h);
            }
        }
    }
    let sheet = wb.doc.sheet_mut(si);
    for c in cols {
        let w = widths.get(&c).copied().unwrap_or(sheet.default_col_width).clamp(20.0, 1000.0).round();
        sheet.col_widths.insert(c, w);
    }
    for r in rows {
        let h = heights.get(&r).copied().unwrap_or(sheet.default_row_height).max(sheet.default_row_height).round();
        if h == sheet.default_row_height {
            sheet.row_heights.remove(&r);
        } else {
            sheet.row_heights.insert(r, h);
        }
    }
}

fn list_u32(op: &Json, key: &str) -> Vec<u32> {
    op.get(key).and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).map(|x| x as u32).collect()).unwrap_or_default()
}

fn upsert<T: Clone>(list: &mut Vec<T>, index: Option<usize>, item: Option<T>) -> Res<()> {
    match (index, item) {
        (None, Some(x)) => list.push(x),
        (Some(i), Some(x)) => {
            if i < list.len() {
                list[i] = x
            } else {
                list.push(x)
            }
        }
        (Some(i), None) => {
            if i < list.len() {
                list.remove(i);
            } else {
                return Err(format!("no item {i}"));
            }
        }
        (None, None) => {}
    }
    Ok(())
}

/// Refuses ops a protected sheet or workbook does not allow.
fn check_protection(wb: &Workbook, kind: &str, op: &Json) -> Res<()> {
    if wb.doc.protection.as_ref().is_some_and(|p| p.structure) && protect::is_structure_op(kind) {
        return Err("protected:book".into());
    }
    if matches!(kind, "addSheet" | "moveSheet" | "props" | "name" | "activeSheet" | "protectBook" | "unprotectBook" | "refreshPivot") && num(op, "sheet").is_none() {
        return Ok(());
    }
    let Ok(si) = sheet_of(wb, op) else { return Ok(()) };
    protect::guard(&wb.doc.sheets[si], &wb.styles, kind, op)?;
    if kind == "copy" {
        // The paste area (and a cut's source) must be unlocked.
        let to_sheet = num(op, "toSheet").map(|v| v as usize).unwrap_or(si);
        if let (Some(from), Some(to), Some(target)) = (op.get("from").and_then(rect_from_json), op.get("to"), wb.doc.sheets.get(to_sheet)) {
            let from = clip_to_used(&wb.doc.sheets[si], from);
            let (tr, tc) = (u(to, "r").unwrap_or(0), u(to, "c").unwrap_or(0));
            let transpose = op.get("transpose").and_then(|v| v.as_bool()).unwrap_or(false);
            let (h, w) = if transpose { (from.cols(), from.rows()) } else { (from.rows(), from.cols()) };
            let area = Rect::new(tr, tc, (tr + h - 1).min(MAX_ROWS - 1), (tc + w - 1).min(MAX_COLS - 1));
            if target.protection.is_some() {
                if text(op, "what") == Some("formats") {
                    if !target.protection.as_ref().is_some_and(|p| p.format_cells) {
                        return Err("protected:format".into());
                    }
                } else if (area.r1..=area.r2).any(|r| (area.c1..=area.c2).any(|c| target.locked(&wb.styles, r, c))) {
                    return Err("protected:cell".into());
                }
            }
            if target.data_tables.iter().any(|t| t.results().is_some_and(|x| x.intersects(&area))) {
                return Err("protected:dataTable".into());
            }
            let cut = op.get("cut").and_then(|v| v.as_bool()).unwrap_or(false);
            if cut && wb.doc.sheets[si].protection.is_some() && wb.doc.sheets[si].cells_in(from).any(|(r, c, _)| wb.doc.sheets[si].locked(&wb.styles, r, c)) {
                return Err("protected:cell".into());
            }
        }
    }
    Ok(())
}

/// Automatic subtotals: a total row under each group of equal values in `groupBy`, a grand
/// total, and an outline.
fn subtotal(wb: &mut Workbook, si: usize, op: &Json) -> Res<()> {
    let mut r = clip_to_used(&wb.doc.sheets[si], rect(op, "range")?);
    let by = u(op, "groupBy")?;
    let func = text(op, "func").unwrap_or("sum");
    let n = outline::subtotal_number(func).ok_or_else(|| format!("invalid: no subtotal function {func}"))?;
    let cols = list_u32(op, "cols");
    if cols.is_empty() {
        return Err("invalid: choose at least one column to total".into());
    }
    if by < r.c1 || by > r.c2 || cols.iter().any(|c| *c < r.c1 || *c > r.c2) {
        return Err("invalid: the columns must be inside the range".into());
    }
    if op.get("replace").and_then(|v| v.as_bool()).unwrap_or(true) {
        let removed = remove_subtotals(wb, si, r)?;
        r.r2 = r.r2.saturating_sub(removed as u32).max(r.r1);
    }
    if r.rows() < 2 {
        return Err("invalid: the range needs a header row and data".into());
    }
    let keys: Vec<String> = (r.r1 + 1..=r.r2).map(|row| wb.doc.sheets[si].value(row, by).plain_text()).collect();
    let ko = wb.lang.starts_with("ko");
    let plan = outline::plan_subtotals(&keys, r.r1, if ko { "요약" } else { "Total" });
    for p in plan.iter().rev() {
        rows_cols(wb, si, p.after + 1, 1, true)?;
    }
    let grand_row = r.r2 + plan.len() as u32 + 1;
    rows_cols(wb, si, grand_row, 1, true)?;
    let bold = |wb: &mut Workbook, row: u32| {
        let patch: Map<String, Json> = [("bold".to_string(), Json::from(true))].into_iter().collect();
        restyle(wb, si, &[Rect::new(row, r.c1, row, r.c2)], &|st, _, _, _| st.patched(&patch));
    };
    for (k, p) in plan.iter().enumerate() {
        let k = k as u32;
        let row = p.after + 1 + k;
        wb.set_input(si, row, by, &p.label)?;
        for &c in &cols {
            wb.set_input(si, row, c, &outline::subtotal_formula(n, c, p.from + k, p.to + k))?;
        }
        bold(wb, row);
    }
    wb.set_input(si, grand_row, by, if ko { "총합계" } else { "Grand Total" })?;
    for &c in &cols {
        wb.set_input(si, grand_row, c, &outline::subtotal_formula(n, c, r.r1 + 1, grand_row - 1))?;
    }
    bold(wb, grand_row);
    let sheet = wb.doc.sheet_mut(si);
    sheet.summary_below = true;
    for row in r.r1 + 1..grand_row {
        sheet.row_levels.remove(&row);
        sheet.collapsed_rows.remove(&row);
    }
    outline::group(sheet, true, r.r1 + 1, grand_row - 1)?;
    for (k, p) in plan.iter().enumerate() {
        let k = k as u32;
        outline::group(sheet, true, p.from + k, p.to + k)?;
    }
    Ok(())
}

/// Deletes the SUBTOTAL rows of a range and its row outline; returns the rows deleted.
fn remove_subtotals(wb: &mut Workbook, si: usize, r: Rect) -> Res<usize> {
    let r = clip_to_used(&wb.doc.sheets[si], r);
    let rows = outline::subtotal_rows(&wb.doc.sheets[si], r);
    for &row in &rows {
        rows_cols(wb, si, row, -1, true)?;
    }
    let last = r.r2.saturating_sub(rows.len() as u32);
    let sheet = wb.doc.sheet_mut(si);
    for row in r.r1..=last.max(r.r1) + 1 {
        if sheet.row_levels.remove(&row).is_some() {
            sheet.hidden_rows.remove(&row);
        }
        sheet.collapsed_rows.remove(&row);
    }
    Ok(rows.len())
}

/// Applies one op.
pub fn apply_op(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Res<()> {
    let kind = text(op, "op").ok_or("op missing")?;
    if !matches!(kind, "activeSheet" | "gridlines" | "zoom" | "outlineCollapse" | "outlineLevel" | "showFormulas") {
        fx.undoable = true;
    }
    check_protection(wb, kind, op)?;
    match kind {
        "set" => {
            let si = sheet_of(wb, op)?;
            let (r, c) = (u(op, "r")?, u(op, "c")?);
            let input = text(op, "input").unwrap_or("");
            if r >= MAX_ROWS || c >= MAX_COLS {
                return Err("outside the sheet".into());
            }
            validate(wb, si, r, c, input)?;
            let grew = crate::tables::auto_expand(wb, si, r, c, input);
            wb.set_input(si, r, c, input)?;
            fx.changed.push((si, r, c));
            crate::tables::after_set(wb, si, r, c, input, grew, fx)?;
        }
        "cellImage" => {
            let si = sheet_of(wb, op)?;
            let (r, c) = (u(op, "r")?, u(op, "c")?);
            if r >= MAX_ROWS || c >= MAX_COLS {
                return Err("outside the sheet".into());
            }
            let src = text(op, "src").filter(|s| !s.is_empty()).ok_or("src missing")?;
            let size = |k: &str| op.get(k).and_then(|v| v.as_f64()).filter(|v| *v > 0.0);
            let sizing = op.get("sizing").and_then(|v| v.as_u64()).unwrap_or(0).min(3) as u8;
            let alt = text(op, "alt").unwrap_or("").replace('\u{1f}', " ");
            wb.set_input(si, r, c, &crate::value::image_value(src, &alt, sizing, size("h"), size("w")))?;
            fx.changed.push((si, r, c));
        }
        "setMany" => {
            let si = sheet_of(wb, op)?;
            let (r0, c0) = (u(op, "r")?, u(op, "c")?);
            let rows = op.get("rows").and_then(|v| v.as_array()).ok_or("missing rows")?;
            for (i, row) in rows.iter().enumerate() {
                for (j, v) in row.as_array().map(|a| a.as_slice()).unwrap_or(&[]).iter().enumerate() {
                    let (r, c) = (r0 + i as u32, c0 + j as u32);
                    if r >= MAX_ROWS || c >= MAX_COLS {
                        continue;
                    }
                    let input = match v {
                        Json::String(s) => s.clone(),
                        Json::Null => String::new(),
                        other => other.to_string(),
                    };
                    validate(wb, si, r, c, &input)?;
                    wb.set_input(si, r, c, &input)?;
                    fx.changed.push((si, r, c));
                }
            }
        }
        "clear" => {
            let si = sheet_of(wb, op)?;
            let what = text(op, "what").unwrap_or("all");
            for r in rects(op, "ranges")? {
                let r = clip_to_used(&wb.doc.sheets[si], r);
                let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells_in(r).map(|(a, b, _)| (a, b)).collect();
                for (rr, cc) in keys {
                    if matches!(what, "all" | "contents")
                        && wb.doc.sheets[si].get(rr, cc).is_some_and(|c| !c.input.is_empty()) {
                            wb.set_input(si, rr, cc, "")?;
                        }
                    let sheet = wb.doc.sheet_mut(si);
                    if let Some(cell) = sheet.cells.get_mut(&(rr, cc)) {
                        match what {
                            "all" => {
                                cell.style = 0;
                                cell.note = None;
                                cell.link = None;
                            }
                            "formats" => cell.style = 0,
                            "comments" => cell.note = None,
                            "links" => cell.link = None,
                            _ => {}
                        }
                    }
                    sheet.tidy(rr, cc);
                    fx.changed.push((si, rr, cc));
                }
            }
        }
        "style" => {
            let si = sheet_of(wb, op)?;
            let patch = op.get("patch").and_then(|v| v.as_object()).cloned().unwrap_or_default();
            let ranges = rects(op, "ranges")?;
            let changed = restyle(wb, si, &ranges, &|st, _, _, _| st.patched(&patch));
            fx.changed.extend(changed);
        }
        "border" => {
            let si = sheet_of(wb, op)?;
            let preset = text(op, "preset").unwrap_or("all").to_string();
            let side = BorderSide { style: text(op, "style").unwrap_or("thin").to_string(), color: text(op, "color").map(String::from) };
            let ranges = rects(op, "ranges")?;
            let changed = restyle(wb, si, &ranges, &|st, r, c, rect| border_preset(st, &preset, &side, r, c, rect));
            fx.changed.extend(changed);
        }
        "insertRows" | "deleteRows" | "insertCols" | "deleteCols" => {
            let si = sheet_of(wb, op)?;
            let at = u(op, "at")?;
            let n = u(op, "count").unwrap_or(1) as i64;
            let rows = kind.ends_with("Rows");
            let n = if kind.starts_with("delete") { -n } else { n };
            rows_cols(wb, si, at, n, rows)?;
            fx.full = true;
        }
        "insertCells" | "deleteCells" => {
            let si = sheet_of(wb, op)?;
            let r = rect(op, "range")?;
            let dir = text(op, "shift").unwrap_or(if kind == "insertCells" { "down" } else { "up" });
            shift_cells(wb, si, r, dir)?;
            fx.full = true;
        }
        "colWidth" => {
            let si = sheet_of(wb, op)?;
            let w = num(op, "width").ok_or("missing width")?.max(0.0);
            let sheet = wb.doc.sheet_mut(si);
            for c in list_u32(op, "cols") {
                sheet.col_widths.insert(c, w);
            }
        }
        "rowHeight" => {
            let si = sheet_of(wb, op)?;
            let h = num(op, "height").ok_or("missing height")?.max(0.0);
            let sheet = wb.doc.sheet_mut(si);
            for r in list_u32(op, "rows") {
                sheet.row_heights.insert(r, h);
            }
        }
        "autoFit" => {
            let si = sheet_of(wb, op)?;
            auto_fit(wb, si, op);
        }
        "hide" => {
            let si = sheet_of(wb, op)?;
            let hidden = op.get("hidden").and_then(|v| v.as_bool()).unwrap_or(true);
            let rows = list_u32(op, "rows");
            let cols = list_u32(op, "cols");
            let sheet = wb.doc.sheet_mut(si);
            for r in rows {
                if hidden {
                    sheet.hidden_rows.insert(r);
                } else {
                    sheet.hidden_rows.remove(&r);
                }
            }
            for c in cols {
                if hidden {
                    sheet.hidden_cols.insert(c);
                } else {
                    sheet.hidden_cols.remove(&c);
                }
            }
            // SUBTOTAL(10x) depends on hidden rows.
            fx.full = true;
        }
        "merge" => {
            let si = sheet_of(wb, op)?;
            let r = clip_to_used(&wb.doc.sheets[si], rect(op, "range")?);
            let mode = text(op, "mode").unwrap_or("merge");
            let pieces: Vec<Rect> = if mode == "across" { (r.r1..=r.r2).map(|row| Rect::new(row, r.c1, row, r.c2)).collect() } else { vec![r] };
            for p in pieces {
                if p.area() < 2 {
                    continue;
                }
                let sheet = wb.doc.sheet_mut(si);
                sheet.merges.retain(|m| !m.intersects(&p));
                sheet.merges.push(p);
                // Only the top-left content stays.
                let keys: Vec<(u32, u32)> = sheet.cells_in(p).map(|(a, b, _)| (a, b)).filter(|k| *k != (p.r1, p.c1)).collect();
                for (rr, cc) in keys {
                    if wb.doc.sheets[si].get(rr, cc).is_some_and(|c| !c.input.is_empty()) {
                        wb.set_input(si, rr, cc, "")?;
                        fx.changed.push((si, rr, cc));
                    }
                }
                if mode == "center" {
                    let patch: Map<String, Json> = [("hAlign".to_string(), Json::from("center")), ("vAlign".to_string(), Json::from("middle"))].into_iter().collect();
                    let changed = restyle(wb, si, &[Rect::cell(p.r1, p.c1)], &|st, _, _, _| st.patched(&patch));
                    fx.changed.extend(changed);
                }
            }
        }
        "unmerge" => {
            let si = sheet_of(wb, op)?;
            let r = rect(op, "range")?;
            wb.doc.sheet_mut(si).merges.retain(|m| !m.intersects(&r));
        }
        "freeze" => {
            let si = sheet_of(wb, op)?;
            let rows = u(op, "rows").unwrap_or(0);
            let cols = u(op, "cols").unwrap_or(0);
            wb.doc.sheet_mut(si).freeze = (rows, cols);
        }
        "sort" => {
            let si = sheet_of(wb, op)?;
            let changed = sort(wb, si, op)?;
            fx.changed.extend(changed);
            fx.full = true;
        }
        "filter" => {
            let si = sheet_of(wb, op)?;
            let range = op.get("range").and_then(rect_from_json);
            wb.doc.sheet_mut(si).filter = range.map(|r| Filter { range: r, columns: BTreeMap::new() });
            fx.full = true;
        }
        "filterColumn" => {
            let si = sheet_of(wb, op)?;
            let col = u(op, "col")?;
            let crit = op.get("criteria").cloned().unwrap_or(Json::Null);
            let sheet = wb.doc.sheet_mut(si);
            let f = sheet.filter.as_mut().ok_or("no filter on this sheet")?;
            let col = if col < f.range.c1 && f.range.c1 + col <= f.range.c2 { f.range.c1 + col } else { col };
            if crit.is_null() {
                f.columns.remove(&col.to_string());
            } else {
                f.columns.insert(col.to_string(), crit);
            }
            fx.full = true;
        }
        "fill" => {
            let si = sheet_of(wb, op)?;
            let from = rect(op, "from")?;
            let to = rect(op, "to")?;
            let changed = fill(wb, si, from, to)?;
            fx.changed.extend(changed);
        }
        "copy" => {
            let si = sheet_of(wb, op)?;
            let (changed, structural) = copy(wb, si, op)?;
            fx.changed.extend(changed);
            fx.full |= structural;
        }
        "addSheet" => {
            let at = num(op, "at").map(|v| v as usize).unwrap_or(wb.doc.sheets.len()).min(wb.doc.sheets.len());
            let name = match text(op, "name") {
                Some(n) => {
                    valid_sheet_name(wb, n, None)?;
                    n.to_string()
                }
                None => new_sheet_name(wb),
            };
            wb.doc.sheets.insert(at, Arc::new(Sheet::new(&name)));
            if wb.doc.active >= at && wb.doc.sheets.len() > 1 {
                wb.doc.active += 1;
            }
            wb.doc.active = at;
            fx.full = true;
        }
        "deleteSheet" => {
            let si = sheet_of(wb, op)?;
            if wb.doc.sheets.len() <= 1 {
                return Err("a workbook keeps at least one sheet".into());
            }
            let name = wb.doc.sheets[si].name.clone();
            wb.doc.sheets.remove(si);
            shift_all(wb, &Shift::DeleteSheet { name });
            if wb.doc.active >= wb.doc.sheets.len() || wb.doc.active > si {
                wb.doc.active = wb.doc.active.saturating_sub(1).min(wb.doc.sheets.len() - 1);
            }
            fx.full = true;
        }
        "renameSheet" => {
            let si = sheet_of(wb, op)?;
            let name = text(op, "name").ok_or("missing name")?.trim().to_string();
            valid_sheet_name(wb, &name, Some(si))?;
            let old = wb.doc.sheets[si].name.clone();
            if old != name {
                wb.doc.sheet_mut(si).name = name.clone();
                shift_all(wb, &Shift::RenameSheet { old, new: name });
            }
        }
        "moveSheet" => {
            let from = u(op, "from")? as usize;
            let to = u(op, "to")? as usize;
            if from >= wb.doc.sheets.len() {
                return Err("no such sheet".into());
            }
            let active_name = wb.doc.sheets[wb.doc.active].name.clone();
            let s = wb.doc.sheets.remove(from);
            let to = to.min(wb.doc.sheets.len());
            wb.doc.sheets.insert(to, s);
            wb.doc.active = wb.doc.sheet_index(&active_name).unwrap_or(0);
            fx.full = true;
        }
        "copySheet" => {
            let si = sheet_of(wb, op)?;
            let at = num(op, "at").map(|v| v as usize).unwrap_or(si + 1).min(wb.doc.sheets.len());
            let mut copy = (*wb.doc.sheets[si]).clone();
            copy.name = unique_sheet_name(wb, &copy.name);
            for (i, ch) in copy.charts.iter_mut().enumerate() {
                ch.id = format!("{}-{}", ch.id, i + 1);
            }
            wb.doc.sheets.insert(at, Arc::new(copy));
            wb.doc.active = at;
            fx.full = true;
        }
        "sheetColor" => {
            let si = sheet_of(wb, op)?;
            wb.doc.sheet_mut(si).color = text(op, "color").map(String::from);
        }
        "hideSheet" => {
            let si = sheet_of(wb, op)?;
            let hidden = op.get("hidden").and_then(|v| v.as_bool()).unwrap_or(true);
            if hidden && wb.doc.sheets.iter().enumerate().filter(|(i, s)| *i != si && !s.hidden).count() == 0 {
                return Err("at least one sheet stays visible".into());
            }
            wb.doc.sheet_mut(si).hidden = hidden;
            if hidden && wb.doc.active == si {
                wb.doc.active = wb.doc.sheets.iter().position(|s| !s.hidden).unwrap_or(0);
            }
        }
        "activeSheet" => {
            let si = sheet_of(wb, op)?;
            wb.doc.active = si;
        }
        "name" => {
            let name = text(op, "name").ok_or("missing name")?.trim().to_string();
            let lower = name.to_lowercase();
            match op.get("ref").and_then(|v| v.as_str()) {
                Some(r) => {
                    valid_defined_name(&name)?;
                    let def = DefName::new(&name, r);
                    if def.expr.is_none() {
                        return Err(format!("bad reference: {r}"));
                    }
                    match wb.doc.names.iter_mut().find(|n| n.name.to_lowercase() == lower) {
                        Some(n) => *n = def,
                        None => wb.doc.names.push(def),
                    }
                }
                None => wb.doc.names.retain(|n| n.name.to_lowercase() != lower),
            }
            wb.invalidate();
            fx.full = true;
        }
        "chart" => {
            let si = sheet_of(wb, op)?;
            let id = text(op, "id").unwrap_or("").to_string();
            let chart: Option<Chart> = match op.get("chart") {
                Some(Json::Null) | None => None,
                Some(v) => {
                    let mut c: Chart = serde_json::from_value(v.clone()).map_err(|e| format!("bad chart: {e}"))?;
                    crate::chartx::strip_computed(&mut c);
                    if c.id.is_empty() {
                        c.id = id.clone();
                    }
                    Some(c)
                }
            };
            let sheet = wb.doc.sheet_mut(si);
            let idx = sheet.charts.iter().position(|c| c.id == id);
            if chart.is_none() && idx.is_none() {
                return Err(format!("no chart {id}"));
            }
            // A new data range replaces series that were set one by one.
            let mut chart = chart;
            if let (Some(c), Some(old)) = (&mut chart, idx.map(|i| &sheet.charts[i])) {
                if c.data != old.data && c.extra.get("seriesRefs") == old.extra.get("seriesRefs") {
                    c.extra.remove("seriesRefs");
                }
            }
            upsert(&mut sheet.charts, idx, chart)?;
            if let Some(ci) = wb.doc.sheets[si].charts.iter().position(|c| c.id == id) {
                crate::chartx::sync_chart(wb, si, ci);
            }
        }
        "image" => {
            let si = sheet_of(wb, op)?;
            let id = text(op, "id").unwrap_or("").to_string();
            let image: Option<Image> = match op.get("image") {
                Some(Json::Null) | None => None,
                Some(v) => {
                    let mut i: Image = serde_json::from_value(v.clone()).map_err(|e| format!("bad image: {e}"))?;
                    if i.id.is_empty() {
                        i.id = id.clone();
                    }
                    Some(i)
                }
            };
            let sheet = wb.doc.sheet_mut(si);
            let idx = sheet.images.iter().position(|c| c.id == id);
            if image.is_none() && idx.is_none() {
                return Err(format!("no image {id}"));
            }
            upsert(&mut sheet.images, idx, image)?;
        }
        "shapes" => {
            let si = sheet_of(wb, op)?;
            crate::shapes::apply_op(wb.doc.sheet_mut(si), op)?;
        }
        "comment" => {
            let si = sheet_of(wb, op)?;
            let (r, c) = (u(op, "r")?, u(op, "c")?);
            let note: Option<Note> = match op.get("note") {
                Some(Json::Null) | None => None,
                Some(v) => Some(serde_json::from_value(v.clone()).map_err(|e| format!("bad note: {e}"))?),
            };
            let sheet = wb.doc.sheet_mut(si);
            sheet.cell_mut(r, c).note = note;
            sheet.tidy(r, c);
            fx.changed.push((si, r, c));
        }
        "link" => {
            let si = sheet_of(wb, op)?;
            let (r, c) = (u(op, "r")?, u(op, "c")?);
            let url = text(op, "url").map(String::from);
            let sheet = wb.doc.sheet_mut(si);
            sheet.cell_mut(r, c).link = url;
            sheet.tidy(r, c);
            fx.changed.push((si, r, c));
        }
        "conditional" => {
            let si = sheet_of(wb, op)?;
            let index = num(op, "index").map(|v| v as usize);
            let rule: Option<Rule> = match op.get("rule") {
                Some(Json::Null) | None => None,
                Some(v) => Some(serde_json::from_value(v.clone()).map_err(|e| format!("bad rule: {e}"))?),
            };
            if let Some(r) = &rule {
                register_rule_style(&mut wb.styles, r);
            }
            upsert(&mut wb.doc.sheet_mut(si).conditional, index, rule)?;
        }
        "validation" => {
            let si = sheet_of(wb, op)?;
            let index = num(op, "index").map(|v| v as usize);
            let rule: Option<Validation> = match op.get("rule") {
                Some(Json::Null) | None => None,
                Some(v) => Some(serde_json::from_value(v.clone()).map_err(|e| format!("bad rule: {e}"))?),
            };
            upsert(&mut wb.doc.sheet_mut(si).validation, index, rule)?;
        }
        "gridlines" => {
            let si = sheet_of(wb, op)?;
            wb.doc.sheet_mut(si).gridlines = op.get("show").and_then(|v| v.as_bool()).unwrap_or(true);
        }
        "zoom" => {
            let si = sheet_of(wb, op)?;
            wb.doc.sheet_mut(si).zoom = num(op, "zoom").unwrap_or(1.0).clamp(0.1, 4.0);
        }
        "removeDuplicates" => {
            let si = sheet_of(wb, op)?;
            let (changed, n) = remove_duplicates(wb, si, op)?;
            fx.changed.extend(changed);
            fx.count = Some(fx.count.unwrap_or(0) + n);
            fx.full = true;
        }
        "textToColumns" => {
            let si = sheet_of(wb, op)?;
            let changed = text_to_columns(wb, si, op)?;
            fx.changed.extend(changed);
        }
        "protectSheet" => {
            let si = sheet_of(wb, op)?;
            if wb.doc.sheets[si].protection.is_some() {
                return Err("invalid: the sheet is already protected".into());
            }
            let mut p: SheetProtection = match op.get("allow") {
                Some(v) if v.is_object() => serde_json::from_value(v.clone()).map_err(|e| format!("bad allow: {e}"))?,
                _ => SheetProtection::default(),
            };
            p.password = protect::password_of(text(op, "password").unwrap_or(""));
            wb.doc.sheet_mut(si).protection = Some(p);
        }
        "unprotectSheet" => {
            let si = sheet_of(wb, op)?;
            let p = wb.doc.sheets[si].protection.as_ref().ok_or("invalid: the sheet is not protected")?;
            if !protect::verify(&p.password, text(op, "password").unwrap_or("")) {
                return Err("protected:password".into());
            }
            wb.doc.sheet_mut(si).protection = None;
        }
        "protectBook" => {
            if wb.doc.protection.is_some() {
                return Err("invalid: the workbook is already protected".into());
            }
            wb.doc.protection = Some(BookProtection {
                password: protect::password_of(text(op, "password").unwrap_or("")),
                structure: op.get("structure").and_then(|v| v.as_bool()).unwrap_or(true),
                windows: op.get("windows").and_then(|v| v.as_bool()).unwrap_or(false),
            });
        }
        "unprotectBook" => {
            let p = wb.doc.protection.as_ref().ok_or("invalid: the workbook is not protected")?;
            if !protect::verify(&p.password, text(op, "password").unwrap_or("")) {
                return Err("protected:password".into());
            }
            wb.doc.protection = None;
        }
        "group" | "ungroup" => {
            let si = sheet_of(wb, op)?;
            let rows = text(op, "axis").unwrap_or("rows") != "cols";
            let (from, to) = (u(op, "from")?, u(op, "to")?);
            let sheet = wb.doc.sheet_mut(si);
            if kind == "group" {
                outline::group(sheet, rows, from, to)?;
            } else {
                outline::ungroup(sheet, rows, from, to)?;
            }
            fx.full = true;
        }
        "outlineCollapse" => {
            let si = sheet_of(wb, op)?;
            let rows = text(op, "axis").unwrap_or("rows") != "cols";
            let collapsed = op.get("collapsed").and_then(|v| v.as_bool()).unwrap_or(true);
            outline::collapse(wb.doc.sheet_mut(si), rows, u(op, "at")?, collapsed)?;
            fx.full = true;
        }
        "outlineLevel" => {
            let si = sheet_of(wb, op)?;
            let rows = text(op, "axis").unwrap_or("rows") != "cols";
            let level = u(op, "level")?.clamp(1, 8) as u8;
            outline::show_level(wb.doc.sheet_mut(si), rows, level);
            fx.full = true;
        }
        "clearOutline" => {
            let si = sheet_of(wb, op)?;
            let axis = text(op, "axis").unwrap_or("both");
            let sheet = wb.doc.sheet_mut(si);
            if axis != "cols" {
                outline::clear(sheet, true);
            }
            if axis != "rows" {
                outline::clear(sheet, false);
            }
            fx.full = true;
        }
        "outlineSettings" => {
            let si = sheet_of(wb, op)?;
            let sheet = wb.doc.sheet_mut(si);
            if let Some(b) = op.get("summaryBelow").and_then(|v| v.as_bool()) {
                sheet.summary_below = b;
            }
            if let Some(b) = op.get("summaryRight").and_then(|v| v.as_bool()) {
                sheet.summary_right = b;
            }
        }
        "subtotal" => {
            let si = sheet_of(wb, op)?;
            subtotal(wb, si, op)?;
            fx.full = true;
        }
        "removeSubtotals" => {
            let si = sheet_of(wb, op)?;
            let n = remove_subtotals(wb, si, rect(op, "range")?)?;
            fx.count = Some(fx.count.unwrap_or(0) + n);
            fx.full = true;
        }
        "sparkline" => {
            let si = sheet_of(wb, op)?;
            let index = num(op, "index").map(|v| v as usize);
            let group: Option<SparkGroup> = match op.get("group") {
                Some(Json::Null) | None => None,
                Some(v) => {
                    let g: SparkGroup = serde_json::from_value(v.clone()).map_err(|e| format!("bad sparkline group: {e}"))?;
                    if !matches!(g.kind.as_str(), "line" | "column" | "winLoss") {
                        return Err(format!("invalid: no sparkline type {}", g.kind));
                    }
                    if g.items.is_empty() {
                        return Err("invalid: a sparkline group needs at least one sparkline".into());
                    }
                    for it in &g.items {
                        if pivot::resolve(&wb.doc, si, &it.data).is_none() {
                            return Err("invalid: the data range is not valid".into());
                        }
                    }
                    Some(g)
                }
            };
            let sheet = wb.doc.sheet_mut(si);
            if let Some(g) = &group {
                // A cell keeps one sparkline: others there leave their groups.
                for (i, other) in sheet.sparklines.iter_mut().enumerate() {
                    if Some(i) != index {
                        other.items.retain(|x| !g.items.iter().any(|y| (y.r, y.c) == (x.r, x.c)));
                    }
                }
            }
            upsert(&mut sheet.sparklines, index, group)?;
            sheet.sparklines.retain(|g| !g.items.is_empty());
        }
        "pivot" => {
            let si = sheet_of(wb, op)?;
            let id = text(op, "id").unwrap_or("").to_string();
            let idx = wb.doc.sheets[si].pivots.iter().position(|p| !id.is_empty() && p.id == id);
            match op.get("pivot") {
                Some(Json::Null) | None => {
                    let i = idx.ok_or_else(|| format!("no pivot table {id}"))?;
                    let area = wb.doc.sheets[si].pivots[i].range;
                    fx.changed.extend(pivot::clear_area(wb, si, area));
                    wb.doc.sheet_mut(si).pivots.remove(i);
                }
                Some(v) => {
                    let mut p: Pivot = serde_json::from_value(v.clone()).map_err(|e| format!("bad pivot table: {e}"))?;
                    if p.values.is_empty() && p.rows.is_empty() && p.cols.is_empty() {
                        return Err("invalid: add at least one field to the pivot table".into());
                    }
                    pivot::edit::check(&wb.doc, si, &p)?;
                    if p.id.is_empty() {
                        // Slicers and charts name a table by its id, from other sheets too.
                        p.id = if id.is_empty() { (1..).map(|n| format!("pivot{n}")).find(|x| !wb.doc.sheets.iter().any(|s| s.pivots.iter().any(|q| &q.id == x))).unwrap_or_default() } else { id.clone() };
                    }
                    let sheet = wb.doc.sheet_mut(si);
                    if p.name.is_empty() {
                        p.name = format!("PivotTable{}", sheet.pivots.len() + 1);
                    }
                    let i = match idx {
                        Some(i) => {
                            p.range = sheet.pivots[i].range;
                            sheet.pivots[i] = p;
                            i
                        }
                        None => {
                            p.range = None;
                            sheet.pivots.push(p);
                            sheet.pivots.len() - 1
                        }
                    };
                    fx.changed.extend(pivot::draw(wb, si, i)?);
                }
            }
            fx.full = true;
        }
        k if pivot::edit::OPS.contains(&k) => {
            let si = sheet_of(wb, op)?;
            pivot::edit::run(wb, si, k, op, fx)?;
        }
        "refreshPivot" => {
            let sheets: Vec<usize> = match num(op, "sheet") {
                Some(_) => vec![sheet_of(wb, op)?],
                None => (0..wb.doc.sheets.len()).collect(),
            };
            let id = text(op, "id");
            let mut any = false;
            for si in sheets {
                for i in 0..wb.doc.sheets[si].pivots.len() {
                    if id.is_none_or(|x| wb.doc.sheets[si].pivots[i].id == x) {
                        fx.changed.extend(pivot::draw(wb, si, i)?);
                        any = true;
                    }
                }
            }
            if !any {
                return Err("invalid: there is no pivot table to refresh".into());
            }
            fx.full = true;
        }
        "scenario" => {
            let si = sheet_of(wb, op)?;
            let index = num(op, "index").map(|v| v as usize);
            let sc: Option<Scenario> = match op.get("scenario") {
                Some(Json::Null) | None => None,
                Some(v) => {
                    let mut sc: Scenario = serde_json::from_value(v.clone()).map_err(|e| format!("bad scenario: {e}"))?;
                    sc.name = sc.name.trim().to_string();
                    if sc.name.is_empty() {
                        return Err("invalid: a scenario needs a name".into());
                    }
                    if sc.cells.is_empty() || sc.cells.len() > 32 {
                        return Err("invalid: a scenario changes 1 to 32 cells".into());
                    }
                    let sheet = &wb.doc.sheets[si];
                    if sheet.scenarios.iter().enumerate().any(|(i, x)| Some(i) != index && x.name.eq_ignore_ascii_case(&sc.name)) {
                        return Err("invalid: a scenario with this name already exists".into());
                    }
                    while sc.values.len() < sc.cells.len() {
                        let a = sc.cells[sc.values.len()];
                        sc.values.push(sheet.get(a.r, a.c).map(|x| x.input.clone()).unwrap_or_default());
                    }
                    sc.values.truncate(sc.cells.len());
                    Some(sc)
                }
            };
            upsert(&mut wb.doc.sheet_mut(si).scenarios, index, sc)?;
        }
        "showScenario" => {
            let si = sheet_of(wb, op)?;
            let i = u(op, "index")? as usize;
            let sc = wb.doc.sheets[si].scenarios.get(i).cloned().ok_or("no such scenario")?;
            for (a, v) in sc.cells.iter().zip(&sc.values) {
                if wb.doc.sheets[si].locked(&wb.styles, a.r, a.c) {
                    return Err("protected:cell".into());
                }
                wb.set_input(si, a.r, a.c, v)?;
                fx.changed.push((si, a.r, a.c));
            }
        }
        "scenarioSummary" => {
            let si = sheet_of(wb, op)?;
            if wb.doc.sheets[si].scenarios.is_empty() {
                return Err("invalid: there are no scenarios on this sheet".into());
            }
            let results: Vec<(u32, u32)> = match op.get("results") {
                Some(Json::Array(a)) => a.iter().filter_map(|v| rect_from_json(v).map(|r| (r.r1, r.c1))).collect(),
                Some(Json::String(t)) => whatif::parse_cells(t),
                _ => Vec::new(),
            };
            let rows = whatif::scenario_summary(wb, si, &results);
            let base = if wb.lang.starts_with("ko") { "시나리오 요약" } else { "Scenario Summary" };
            let name = if wb.doc.sheet_index(base).is_none() { base.to_string() } else { unique_sheet_name(wb, base) };
            let at = si + 1;
            wb.doc.sheets.insert(at, Arc::new(Sheet::new(&name)));
            wb.doc.active = at;
            let bold = wb.styles.add(Style { bold: Some(true), ..Default::default() });
            let head = wb.styles.add(Style { bold: Some(true), fill: Some("#dde7f5".into()), ..Default::default() });
            for (r, row) in rows.iter().enumerate() {
                for (c, v) in row.iter().enumerate() {
                    let input = crate::io::input_for_value(v, "General");
                    wb.set_input(at, r as u32, c as u32, &input)?;
                    let style = if r == 0 || (r == 1 && c > 0) { head } else if c == 0 && row.len() == 1 { bold } else { 0 };
                    let s = wb.doc.sheet_mut(at);
                    s.cell_mut(r as u32, c as u32).style = style;
                    s.tidy(r as u32, c as u32);
                }
            }
            let s = wb.doc.sheet_mut(at);
            s.col_widths.insert(0, 120.0);
            s.col_widths.insert(1, 110.0);
            fx.full = true;
        }
        "dataTable" => {
            let si = sheet_of(wb, op)?;
            let range = rect(op, "range")?;
            if op.get("remove").and_then(|v| v.as_bool()).unwrap_or(false) {
                let sheet = &wb.doc.sheets[si];
                let i = sheet.data_tables.iter().position(|t| t.range.intersects(&range)).ok_or("invalid: there is no data table there")?;
                let t = wb.doc.sheet_mut(si).data_tables.remove(i);
                if let Some(res) = t.results() {
                    let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells_in(res).map(|(r, c, _)| (r, c)).collect();
                    let sheet = wb.doc.sheet_mut(si);
                    for (r, c) in keys {
                        if let Some(cell) = sheet.cells.get_mut(&(r, c)) {
                            cell.value = Value::Empty;
                        }
                        sheet.tidy(r, c);
                        fx.changed.push((si, r, c));
                    }
                }
            } else {
                let at = |k: &str| -> Option<At> { op.get(k).and_then(rect_from_json).map(|r| At { r: r.r1, c: r.c1 }) };
                let t = DataTable { range, row_input: at("rowInput"), col_input: at("colInput") };
                let res = t.results().ok_or("invalid: a data table needs at least two rows and two columns")?;
                if t.row_input.is_none() && t.col_input.is_none() {
                    return Err("invalid: give a row input cell, a column input cell, or both".into());
                }
                if [t.row_input, t.col_input].into_iter().flatten().any(|a| range.contains(a.r, a.c)) {
                    return Err("invalid: the input cells must be outside the data table".into());
                }
                if wb.doc.sheets[si].data_tables.iter().any(|x| x.range.intersects(&range)) {
                    return Err("invalid: data tables cannot overlap".into());
                }
                let keys: Vec<(u32, u32)> = wb.doc.sheets[si].cells_in(res).filter(|(_, _, c)| c.has_content()).map(|(r, c, _)| (r, c)).collect();
                for (r, c) in keys {
                    wb.set_input(si, r, c, "")?;
                    fx.changed.push((si, r, c));
                }
                wb.doc.sheet_mut(si).data_tables.push(t);
            }
            fx.full = true;
        }
        k if k.starts_with("table") || k.starts_with("slicer") => crate::tables::apply_op(wb, k, op, fx)?,
        "props" => {
            if let Some(t) = text(op, "title") {
                wb.doc.props.title = t.to_string();
            }
            if let Some(a) = text(op, "author") {
                wb.doc.props.author = a.to_string();
            }
        }
        k if crate::pagesetup::OPS.contains(&k) => {
            let si = sheet_of(wb, op)?;
            crate::pagesetup::apply_op(wb.doc.sheet_mut(si), k, op)?;
        }
        k if crate::misc::handles(k) => crate::misc::apply_op(wb, k, op, fx)?,
        k if crate::anaops::handles(k) => crate::anaops::apply_op(wb, k, op, fx)?,
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

/// Applies a batch as one step (all or nothing), then recalculates.
pub fn apply(wb: &mut Workbook, ops: &[Json]) -> Res<Effects> {
    let before = wb.doc.clone();
    let mut fx = Effects::default();
    for op in ops {
        let grids: Vec<(usize, crate::shapes::Grid)> = if text(op, "op").is_some_and(resizes) {
            wb.doc.sheets.iter().enumerate().filter(|(_, s)| crate::shapes::has_objects(s)).map(|(i, s)| (i, crate::shapes::Grid::of(s))).collect()
        } else {
            Vec::new()
        };
        if let Err(e) = apply_op(wb, op, &mut fx).and_then(|_| crate::tables::after_batch(wb, &before, &mut fx)) {
            wb.doc = before;
            wb.invalidate();
            wb.pending.clear();
            return Err(e);
        }
        for (i, g) in grids {
            if wb.doc.sheets.get(i).is_some_and(|s| crate::shapes::Grid::of(s) != g) {
                crate::shapes::follow(wb.doc.sheet_mut(i), &g, None);
            }
        }
    }
    crate::misc::keep_book_on_first(&mut wb.doc, crate::misc::book(&before).cloned());
    if fx.full {
        wb.recalc_all();
    } else {
        let changed = std::mem::take(&mut fx.changed);
        wb.recalc(&changed);
        fx.changed = changed;
    }
    Ok(fx)
}

#[cfg(test)]
mod tests;
