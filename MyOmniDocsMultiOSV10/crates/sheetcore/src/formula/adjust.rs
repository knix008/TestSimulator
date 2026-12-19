//! Reference adjustment: inserted / deleted rows, columns and cells, moved ranges,
//! renamed / deleted sheets, and relative copies.

use super::{CRef, Expr, RefExpr};
use crate::addr::{Rect, MAX_COLS, MAX_ROWS};

#[derive(Debug, Clone)]
pub enum Shift {
    InsertRows { sheet: String, at: u32, n: u32 },
    DeleteRows { sheet: String, at: u32, n: u32 },
    InsertCols { sheet: String, at: u32, n: u32 },
    DeleteCols { sheet: String, at: u32, n: u32 },
    /// Cells inserted in `band` columns from row `at`, pushing down.
    CellsDown { sheet: String, c1: u32, c2: u32, at: u32, n: u32 },
    /// Cells `at..at+n` deleted in `band` columns, pulling up.
    CellsUp { sheet: String, c1: u32, c2: u32, at: u32, n: u32 },
    CellsRight { sheet: String, r1: u32, r2: u32, at: u32, n: u32 },
    CellsLeft { sheet: String, r1: u32, r2: u32, at: u32, n: u32 },
    /// A cut-and-paste of `rect` by (dr, dc), possibly to another sheet.
    Move { sheet: String, rect: Rect, to_sheet: String, dr: i64, dc: i64 },
    RenameSheet { old: String, new: String },
    /// `before` / `after`: its neighbours, where a span of sheets that ended on it ends now.
    DeleteSheet { name: String, before: Option<String>, after: Option<String> },
}

/// What a sheet name in a reference (one sheet, or the span `Jan:Mar`) becomes; None: the sheet is gone.
fn sheet_after(s: &str, shift: &Shift) -> Option<String> {
    if s.contains('[') {
        return Some(s.to_string()); // another workbook's
    }
    let (a, b) = s.split_once(':').unwrap_or((s, s));
    match shift {
        Shift::RenameSheet { old, new } => {
            let one = |x: &str| if same(x, old) { new.clone() } else { x.to_string() };
            Some(if s.contains(':') { format!("{}:{}", one(a), one(b)) } else { one(s) })
        }
        Shift::DeleteSheet { name, before, after } => {
            let (ga, gb) = (same(a, name), same(b, name));
            if !ga && !gb {
                return Some(s.to_string());
            }
            if ga && gb {
                return None;
            }
            // The end that is left tells which way the span goes.
            let (a, b) = if ga { (after.clone()?, b.to_string()) } else { (a.to_string(), before.clone()?) };
            Some(if same(&a, &b) { a } else { format!("{a}:{b}") })
        }
        _ => Some(s.to_string()),
    }
}

fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

#[derive(Clone, Copy)]
enum Axis {
    Row,
    Col,
}

fn get(c: &CRef, axis: Axis) -> Option<u32> {
    match axis {
        Axis::Row => c.row,
        Axis::Col => c.col,
    }
}
fn set(c: &mut CRef, axis: Axis, v: u32) {
    match axis {
        Axis::Row => c.row = Some(v),
        Axis::Col => c.col = Some(v),
    }
}
fn limit(axis: Axis) -> u32 {
    match axis {
        Axis::Row => MAX_ROWS,
        Axis::Col => MAX_COLS,
    }
}

/// Insert `n` at `at` along an axis. Returns false when the reference falls off the sheet.
fn insert(r: &mut RefExpr, axis: Axis, at: u32, n: u32) -> bool {
    let Some(v1) = get(&r.a, axis) else { return true };
    let max = limit(axis);
    match &mut r.b {
        None => {
            if v1 >= at {
                if v1 + n >= max {
                    return false;
                }
                set(&mut r.a, axis, v1 + n);
            }
        }
        Some(b) => {
            let Some(v2) = get(b, axis) else { return true };
            let (lo, hi) = (v1.min(v2), v1.max(v2));
            // A whole-column / whole-row reference spanning the sheet stays.
            if lo == 0 && hi == max - 1 {
                return true;
            }
            let nlo = if lo >= at { lo + n } else { lo };
            let nhi = if hi >= at { (hi + n).min(max - 1) } else { hi };
            if nlo >= max {
                return false;
            }
            set(&mut r.a, axis, nlo);
            set(b, axis, nhi);
        }
    }
    true
}

/// Delete `at..at+n` along an axis. Returns false when the reference is deleted.
fn delete(r: &mut RefExpr, axis: Axis, at: u32, n: u32) -> bool {
    let Some(v1) = get(&r.a, axis) else { return true };
    let end = at + n;
    match &mut r.b {
        None => {
            if v1 >= at && v1 < end {
                return false;
            }
            if v1 >= end {
                set(&mut r.a, axis, v1 - n);
            }
        }
        Some(b) => {
            let Some(v2) = get(b, axis) else { return true };
            let (lo, hi) = (v1.min(v2), v1.max(v2));
            if lo == 0 && hi == limit(axis) - 1 {
                return true;
            }
            let nlo = if lo < at { lo } else if lo >= end { lo - n } else { at };
            let nhi = if hi < at {
                hi as i64
            } else if hi >= end {
                (hi - n) as i64
            } else {
                at as i64 - 1
            };
            if nhi < nlo as i64 {
                return false;
            }
            set(&mut r.a, axis, nlo);
            set(b, axis, nhi as u32);
        }
    }
    true
}

/// The span of a reference along the other axis lies inside `lo..=hi`.
fn within(r: &RefExpr, axis: Axis, lo: u32, hi: u32) -> bool {
    let Some(a) = get(&r.a, axis) else { return false };
    let b = r.b.as_ref().map_or(Some(a), |b| get(b, axis));
    let Some(b) = b else { return false };
    a.min(b) >= lo && a.max(b) <= hi
}

fn bounds(r: &RefExpr) -> Option<Rect> {
    let a = &r.a;
    let b = r.b.as_ref().unwrap_or(a);
    let r1 = a.row.unwrap_or(0).min(b.row.unwrap_or(0));
    let r2 = a.row.map_or(MAX_ROWS - 1, |ar| ar.max(b.row.unwrap_or(0)));
    let c1 = a.col.unwrap_or(0).min(b.col.unwrap_or(0));
    let c2 = a.col.map_or(MAX_COLS - 1, |ac| ac.max(b.col.unwrap_or(0)));
    Some(Rect::new(r1, c1, r2, c2))
}

/// Adjusts one reference; `home` is the sheet the formula lives on. Returns true when it changed.
pub fn adjust_ref(r: &mut RefExpr, home: &str, shift: &Shift) -> bool {
    if r.invalid {
        if let (Shift::RenameSheet { .. }, Some(s)) = (shift, &r.sheet) {
            let to = sheet_after(s, shift);
            if to != r.sheet {
                r.sheet = to;
                return true;
            }
        }
        return false;
    }
    let before = r.clone();
    let target = r.sheet.clone().unwrap_or_else(|| home.to_string());
    let ok = match shift {
        Shift::InsertRows { sheet, at, n } if same(sheet, &target) => insert(r, Axis::Row, *at, *n),
        Shift::DeleteRows { sheet, at, n } if same(sheet, &target) => delete(r, Axis::Row, *at, *n),
        Shift::InsertCols { sheet, at, n } if same(sheet, &target) => insert(r, Axis::Col, *at, *n),
        Shift::DeleteCols { sheet, at, n } if same(sheet, &target) => delete(r, Axis::Col, *at, *n),
        Shift::CellsDown { sheet, c1, c2, at, n } if same(sheet, &target) && within(r, Axis::Col, *c1, *c2) => {
            insert(r, Axis::Row, *at, *n)
        }
        Shift::CellsUp { sheet, c1, c2, at, n } if same(sheet, &target) && within(r, Axis::Col, *c1, *c2) => {
            delete(r, Axis::Row, *at, *n)
        }
        Shift::CellsRight { sheet, r1, r2, at, n } if same(sheet, &target) && within(r, Axis::Row, *r1, *r2) => {
            insert(r, Axis::Col, *at, *n)
        }
        Shift::CellsLeft { sheet, r1, r2, at, n } if same(sheet, &target) && within(r, Axis::Row, *r1, *r2) => {
            delete(r, Axis::Col, *at, *n)
        }
        Shift::Move { sheet, rect, to_sheet, dr, dc } if same(sheet, &target) => {
            if let Some(b) = bounds(r) {
                if rect.contains_rect(&b) && r.a.row.is_some() && r.a.col.is_some() {
                    let ok = offset_all(r, *dr, *dc);
                    if !same(to_sheet, &target) || !same(to_sheet, home) {
                        r.sheet = if same(to_sheet, home) && r.sheet.is_none() { None } else { Some(to_sheet.clone()) };
                    }
                    ok
                } else {
                    true
                }
            } else {
                true
            }
        }
        Shift::RenameSheet { .. } | Shift::DeleteSheet { .. } => match r.sheet.as_deref().map(|s| sheet_after(s, shift)) {
            Some(Some(s)) => {
                r.sheet = Some(s);
                true
            }
            Some(None) => false,
            None => true,
        },
        _ => true,
    };
    if !ok {
        r.invalid = true;
    }
    *r != before
}

/// Shifts both ends (absolute or not) by (dr, dc).
fn offset_all(r: &mut RefExpr, dr: i64, dc: i64) -> bool {
    let mut ok = true;
    let mut one = |c: &mut CRef| {
        if let Some(row) = c.row {
            let v = row as i64 + dr;
            if v < 0 || v >= MAX_ROWS as i64 {
                ok = false;
            } else {
                c.row = Some(v as u32);
            }
        }
        if let Some(col) = c.col {
            let v = col as i64 + dc;
            if v < 0 || v >= MAX_COLS as i64 {
                ok = false;
            } else {
                c.col = Some(v as u32);
            }
        }
    };
    one(&mut r.a);
    if let Some(b) = &mut r.b {
        one(b);
    }
    ok
}

/// Adjusts every reference in a formula. Returns true when the text must be reprinted.
pub fn adjust(e: &mut Expr, home: &str, shift: &Shift) -> bool {
    let mut changed = false;
    e.refs_mut(&mut |r| changed |= adjust_ref(r, home, shift));
    if matches!(shift, Shift::RenameSheet { .. } | Shift::DeleteSheet { .. }) {
        // Names written with their sheet (`Sheet1!Rate`).
        e.walk_mut(&mut |x| {
            let Expr::Name(n) = x else { return };
            let Some((sheet, name)) = crate::formula::split_name(n) else { return };
            let to = match sheet_after(&sheet, shift) {
                Some(s) if s == sheet => return,
                Some(s) => Expr::Name(format!("{}{name}", super::print::sheet_prefix(&s))),
                None => Expr::Err(crate::value::ErrKind::Ref),
            };
            *x = to;
            changed = true;
        });
    }
    changed
}

/// Copying a formula by (dr, dc): relative parts move; references that leave the sheet become #REF!.
pub fn offset_relative(e: &mut Expr, dr: i64, dc: i64) -> bool {
    let mut changed = false;
    e.refs_mut(&mut |r| {
        if r.invalid {
            return;
        }
        let mut ok = true;
        let mut one = |c: &mut CRef| {
            if let Some(row) = c.row {
                if !c.row_abs && dr != 0 {
                    let v = row as i64 + dr;
                    if v < 0 || v >= MAX_ROWS as i64 {
                        ok = false;
                    } else {
                        c.row = Some(v as u32);
                    }
                    changed = true;
                }
            }
            if let Some(col) = c.col {
                if !c.col_abs && dc != 0 {
                    let v = col as i64 + dc;
                    if v < 0 || v >= MAX_COLS as i64 {
                        ok = false;
                    } else {
                        c.col = Some(v as u32);
                    }
                    changed = true;
                }
            }
        };
        // Whole rows / columns: only the axis present moves.
        one(&mut r.a);
        if let Some(b) = &mut r.b {
            one(b);
        }
        if !ok {
            r.invalid = true;
        }
    });
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::formula::{parse, print};

    fn adj(f: &str, shift: Shift) -> String {
        let mut e = parse(f).unwrap();
        adjust(&mut e, "Sheet1", &shift);
        print(&e)
    }

    fn rows(at: u32, n: u32) -> Shift {
        Shift::InsertRows { sheet: "Sheet1".into(), at, n }
    }
    fn del_rows(at: u32, n: u32) -> Shift {
        Shift::DeleteRows { sheet: "Sheet1".into(), at, n }
    }

    #[test]
    fn insert_rows() {
        assert_eq!(adj("A1+A5", rows(2, 2)), "A1+A7");
        assert_eq!(adj("SUM(A1:A5)", rows(2, 2)), "SUM(A1:A7)");
        assert_eq!(adj("SUM(A3:A5)", rows(2, 1)), "SUM(A4:A6)");
        assert_eq!(adj("SUM($A$3:$A$5)", rows(0, 1)), "SUM($A$4:$A$6)");
        assert_eq!(adj("SUM(A:A)", rows(0, 1)), "SUM(A:A)");
        assert_eq!(adj("Sheet2!A5", rows(0, 1)), "Sheet2!A5");
        assert_eq!(adj("Sheet1!A5", rows(0, 1)), "Sheet1!A6");
        assert_eq!(adj("SUM(3:5)", rows(0, 1)), "SUM(4:6)");
    }

    #[test]
    fn delete_rows() {
        assert_eq!(adj("A1+A5", del_rows(1, 2)), "A1+A3");
        assert_eq!(adj("A2+1", del_rows(1, 2)), "#REF!+1");
        assert_eq!(adj("SUM(A1:A5)", del_rows(1, 2)), "SUM(A1:A3)");
        assert_eq!(adj("SUM(A2:A3)", del_rows(1, 2)), "SUM(#REF!)");
        assert_eq!(adj("SUM(A2:A6)", del_rows(0, 3)), "SUM(A1:A3)");
        assert_eq!(adj("Sheet1!A2", del_rows(1, 1)), "Sheet1!#REF!");
    }

    #[test]
    fn columns_and_cells() {
        assert_eq!(adj("B1+D1", Shift::InsertCols { sheet: "Sheet1".into(), at: 2, n: 1 }), "B1+E1");
        assert_eq!(adj("SUM(A1:D1)", Shift::DeleteCols { sheet: "Sheet1".into(), at: 1, n: 2 }), "SUM(A1:B1)");
        let s = Shift::CellsDown { sheet: "Sheet1".into(), c1: 0, c2: 0, at: 1, n: 1 };
        assert_eq!(adj("A3+B3", s), "A4+B3");
    }

    #[test]
    fn sheets_and_moves() {
        let s = Shift::RenameSheet { old: "Sheet2".into(), new: "My data".into() };
        assert_eq!(adj("Sheet2!A1*2", s), "'My data'!A1*2");
        assert_eq!(adj("Sheet2!A1*2", Shift::DeleteSheet { name: "Sheet2".into(), before: Some("Sheet1".into()), after: Some("Sheet3".into()) }), "Sheet2!#REF!*2");
        let del = |n: &str, b: &str, a: &str| Shift::DeleteSheet { name: n.into(), before: Some(b.into()), after: Some(a.into()) };
        assert_eq!(adj("SUM(Sheet2:Sheet4!A1)", del("Sheet2", "Sheet1", "Sheet3")), "SUM(Sheet3:Sheet4!A1)");
        assert_eq!(adj("SUM(Sheet2:Sheet3!A1)", del("Sheet3", "Sheet2", "Sheet4")), "SUM(Sheet2!A1)");
        assert_eq!(adj("SUM(Sheet2:Sheet4!A1)", del("Sheet3", "Sheet2", "Sheet4")), "SUM(Sheet2:Sheet4!A1)");
        assert_eq!(adj("SUM(Sheet2:Sheet4!A1)", Shift::RenameSheet { old: "Sheet4".into(), new: "Q 4".into() }), "SUM('Sheet2:Q 4'!A1)");
        assert_eq!(adj("Sheet2!Rate*2", Shift::RenameSheet { old: "Sheet2".into(), new: "My data".into() }), "'My data'!Rate*2");
        let m = Shift::Move { sheet: "Sheet1".into(), rect: Rect::new(0, 0, 1, 1), to_sheet: "Sheet1".into(), dr: 5, dc: 1 };
        assert_eq!(adj("A1+C1", m), "B6+C1");
    }

    #[test]
    fn relative_copy() {
        let mut e = parse("A1+$B$1+B$2+$C3").unwrap();
        offset_relative(&mut e, 1, 1);
        assert_eq!(print(&e), "B2+$B$1+C$2+$C4");
        let mut e = parse("A1").unwrap();
        offset_relative(&mut e, -1, 0);
        assert_eq!(print(&e), "#REF!");
    }
}
