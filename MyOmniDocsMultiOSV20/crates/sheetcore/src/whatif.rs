//! What-if analysis: goal seek, data tables and scenarios. Each works on a scratch copy of the
//! workbook (sheets are shared until written), so the real one only changes by ops.

use crate::addr::{cell_name, Rect};
use crate::calc::Key;
use crate::model::{DataTable, Scenario};
use crate::value::Value;
use crate::workbook::Workbook;

/// A scratch copy that does not run data tables itself.
fn scratch(wb: &Workbook) -> Workbook {
    let mut t = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
    t.tables_off = true;
    t.now_ms = wb.now_ms;
    t.tz_minutes = wb.tz_minutes;
    t.seed = wb.seed;
    t
}

/// Puts a value in a cell of the scratch copy (as a constant).
fn put(t: &mut Workbook, si: usize, r: u32, c: u32, v: &Value) {
    let had_formula = t.doc.sheets[si].get(r, c).is_some_and(|x| x.formula.is_some() || x.spill_size.is_some());
    let cell = t.doc.sheet_mut(si).cell_mut(r, c);
    cell.input = crate::io::input_for_value(v, "General");
    cell.formula = None;
    cell.spill_size = None;
    cell.value = v.clone();
    if had_formula {
        t.invalidate();
    }
}

// ───────────────────────── goal seek

pub struct Seek {
    pub ok: bool,
    pub value: f64,
    pub result: Option<f64>,
    pub iterations: u32,
}

/// Finds the value of `change` that makes the formula in `set` equal `target`.
pub fn goal_seek(wb: &Workbook, si: usize, set: (u32, u32), target: f64, change: (u32, u32)) -> Result<Seek, String> {
    let sheet = &wb.doc.sheets[si];
    if sheet.get(set.0, set.1).is_none_or(|c| c.formula.is_none()) {
        return Err("invalid: the set cell must contain a formula".into());
    }
    if sheet.get(change.0, change.1).is_some_and(|c| c.formula.is_some()) {
        return Err("invalid: the changing cell must contain a value, not a formula".into());
    }
    let start = sheet.value(change.0, change.1).as_num().unwrap_or(0.0);
    let mut t = scratch(wb);
    let mut iterations = 0u32;
    let mut f = |x: f64, iterations: &mut u32| -> Option<f64> {
        *iterations += 1;
        put(&mut t, si, change.0, change.1, &Value::Num(x));
        t.recalc(&[(si, change.0, change.1)]);
        match t.doc.sheets[si].value(set.0, set.1) {
            Value::Num(y) if y.is_finite() => Some(y - target),
            _ => None,
        }
    };
    let tol = 1e-9 * target.abs().max(1.0);
    let done = |x: f64, y: f64, it: u32| Seek { ok: true, value: x, result: Some(y + target), iterations: it };
    // Secant steps from the current value.
    let mut x0 = start;
    let mut y0 = f(x0, &mut iterations);
    if let Some(y) = y0 {
        if y.abs() <= tol {
            return Ok(done(x0, y, iterations));
        }
    }
    let mut x1 = if start == 0.0 { 1.0 } else { start * 1.01 };
    let mut y1 = f(x1, &mut iterations);
    for _ in 0..100 {
        let (Some(a), Some(b)) = (y0, y1) else { break };
        if b.abs() <= tol {
            return Ok(done(x1, b, iterations));
        }
        if b == a {
            break;
        }
        let x2 = x1 - b * (x1 - x0) / (b - a);
        if !x2.is_finite() {
            break;
        }
        x0 = x1;
        y0 = y1;
        x1 = x2;
        y1 = f(x1, &mut iterations);
    }
    // Bracket a sign change around the start, then bisect.
    let base = f(start, &mut iterations);
    let mut bracket: Option<(f64, f64, f64, f64)> = None;
    let mut step = start.abs().max(1.0) * 0.01;
    'search: for _ in 0..80 {
        for x in [start + step, start - step] {
            if let (Some(ya), Some(yb)) = (base, f(x, &mut iterations)) {
                if yb.abs() <= tol {
                    return Ok(done(x, yb, iterations));
                }
                if ya.signum() != yb.signum() {
                    bracket = Some((start, ya, x, yb));
                    break 'search;
                }
            }
        }
        step *= 2.0;
        if step > 1e300 {
            break;
        }
    }
    if let Some((mut a, mut ya, mut b, _)) = bracket {
        for _ in 0..300 {
            let m = (a + b) / 2.0;
            let Some(ym) = f(m, &mut iterations) else { break };
            if ym.abs() <= tol || (b - a).abs() <= 1e-15 * m.abs().max(1.0) {
                return Ok(done(m, ym, iterations));
            }
            if ym.signum() == ya.signum() {
                a = m;
                ya = ym;
            } else {
                b = m;
            }
        }
    }
    // No solution: the closest secant value.
    let y = f(x1, &mut iterations);
    Ok(Seek { ok: false, value: if x1.is_finite() { x1 } else { start }, result: y.map(|v| v + target), iterations })
}

// ───────────────────────── data tables

/// `=TABLE(row input, column input)` as the page shows a result cell.
pub fn table_text(t: &DataTable) -> String {
    let a = |x: &Option<crate::model::At>| x.map(|p| cell_name(p.r, p.c)).unwrap_or_default();
    format!("=TABLE({},{})", a(&t.row_input), a(&t.col_input))
}

/// Recomputes every data table; returns the result cells whose values changed.
pub fn compute_tables(wb: &mut Workbook) -> Vec<Key> {
    let mut jobs: Vec<(usize, DataTable)> = Vec::new();
    for (si, s) in wb.doc.sheets.iter().enumerate() {
        for t in &s.data_tables {
            jobs.push((si, t.clone()));
        }
    }
    if jobs.is_empty() {
        return Vec::new();
    }
    let mut t = scratch(wb);
    let mut results: Vec<(usize, u32, u32, Value)> = Vec::new();
    for (si, table) in jobs {
        let Some(res) = table.results() else { continue };
        let rg = table.range;
        let both = table.row_input.is_some() && table.col_input.is_some();
        // One recalculation per assignment of inputs.
        let mut assignments: Vec<(Vec<(crate::model::At, Value)>, Vec<(u32, u32, u32, u32)>)> = Vec::new();
        if both {
            for r in res.r1..=res.r2 {
                for c in res.c1..=res.c2 {
                    let ins = vec![
                        (table.row_input.unwrap_or_default(), wb.doc.sheets[si].value(rg.r1, c).clone()),
                        (table.col_input.unwrap_or_default(), wb.doc.sheets[si].value(r, rg.c1).clone()),
                    ];
                    assignments.push((ins, vec![(r, c, rg.r1, rg.c1)]));
                }
            }
        } else if let Some(ci) = table.col_input {
            for r in res.r1..=res.r2 {
                let ins = vec![(ci, wb.doc.sheets[si].value(r, rg.c1).clone())];
                assignments.push((ins, (res.c1..=res.c2).map(|c| (r, c, rg.r1, c)).collect()));
            }
        } else if let Some(ri) = table.row_input {
            for c in res.c1..=res.c2 {
                let ins = vec![(ri, wb.doc.sheets[si].value(rg.r1, c).clone())];
                assignments.push((ins, (res.r1..=res.r2).map(|r| (r, c, r, rg.c1)).collect()));
            }
        }
        let originals: Vec<(crate::model::At, Option<crate::model::Cell>)> = [table.row_input, table.col_input].into_iter().flatten().map(|a| (a, t.doc.sheets[si].get(a.r, a.c).cloned())).collect();
        for (ins, outs) in assignments {
            let keys: Vec<Key> = ins.iter().map(|(a, _)| (si, a.r, a.c)).collect();
            for (a, v) in &ins {
                put(&mut t, si, a.r, a.c, v);
            }
            t.recalc(&keys);
            for (r, c, fr, fc) in outs {
                let has_formula = t.doc.sheets[si].get(fr, fc).is_some_and(|x| x.formula.is_some());
                let v = if has_formula { t.doc.sheets[si].value(fr, fc).clone() } else { Value::Empty };
                results.push((si, r, c, v));
            }
        }
        // Put the inputs back for the next table.
        let mut keys = Vec::new();
        for (a, cell) in originals {
            let s = t.doc.sheet_mut(si);
            match cell {
                Some(x) => {
                    s.cells.insert((a.r, a.c), x);
                }
                None => {
                    s.cells.remove(&(a.r, a.c));
                }
            }
            keys.push((si, a.r, a.c));
        }
        t.invalidate();
        t.recalc(&keys);
    }
    let mut changed = Vec::new();
    for (si, r, c, v) in results {
        let same = wb.doc.sheets[si].get(r, c).is_some_and(|x| x.value == v && x.input.is_empty() && x.formula.is_none());
        if same {
            continue;
        }
        let s = wb.doc.sheet_mut(si);
        let cell = s.cell_mut(r, c);
        cell.input.clear();
        cell.formula = None;
        cell.value = v;
        s.tidy(r, c);
        changed.push((si, r, c));
    }
    changed
}

// ───────────────────────── scenarios

/// The summary report of a sheet's scenarios: rows of cells for a new sheet.
pub fn scenario_summary(wb: &Workbook, si: usize, results: &[(u32, u32)]) -> Vec<Vec<Value>> {
    let ko = wb.lang.starts_with("ko");
    let s = |t: &str| Value::Str(t.to_string());
    let sheet = &wb.doc.sheets[si];
    let list: &[Scenario] = &sheet.scenarios;
    let mut changing: Vec<(u32, u32)> = Vec::new();
    for sc in list {
        for a in &sc.cells {
            if !changing.contains(&(a.r, a.c)) {
                changing.push((a.r, a.c));
            }
        }
    }
    let mut rows: Vec<Vec<Value>> = Vec::new();
    rows.push(vec![s(if ko { "시나리오 요약" } else { "Scenario Summary" })]);
    let mut head = vec![s(""), s(if ko { "현재 값:" } else { "Current Values:" })];
    head.extend(list.iter().map(|x| s(&x.name)));
    rows.push(head);
    rows.push(vec![s(if ko { "변경 셀:" } else { "Changing Cells:" })]);
    for &(r, c) in &changing {
        let mut row = vec![s(&cell_name(r, c)), sheet.value(r, c).clone()];
        for sc in list {
            let v = sc.cells.iter().position(|a| (a.r, a.c) == (r, c)).and_then(|i| sc.values.get(i)).map(|t| parse_value(t)).unwrap_or_else(|| sheet.value(r, c).clone());
            row.push(v);
        }
        rows.push(row);
    }
    if !results.is_empty() {
        rows.push(vec![s(if ko { "결과 셀:" } else { "Result Cells:" })]);
        let mut per: Vec<Vec<Value>> = Vec::new();
        for sc in list {
            let mut t = scratch(wb);
            let mut keys = Vec::new();
            for (a, v) in sc.cells.iter().zip(&sc.values) {
                if t.set_input(si, a.r, a.c, v).is_ok() {
                    keys.push((si, a.r, a.c));
                }
            }
            t.recalc(&keys);
            per.push(results.iter().map(|&(r, c)| t.doc.sheets[si].value(r, c).clone()).collect());
        }
        for (k, &(r, c)) in results.iter().enumerate() {
            let mut row = vec![s(&cell_name(r, c)), sheet.value(r, c).clone()];
            for p in &per {
                row.push(p[k].clone());
            }
            rows.push(row);
        }
    }
    rows
}

fn parse_value(t: &str) -> Value {
    match crate::numfmt::parse_input(t, 2026) {
        crate::numfmt::Parsed::Num(n, _) => Value::Num(n),
        crate::numfmt::Parsed::Bool(b) => Value::Bool(b),
        crate::numfmt::Parsed::Err(e) => Value::Err(e),
        crate::numfmt::Parsed::Text(s) => Value::Str(s),
    }
}

/// Cells of a scenario parsed from "B1,B2" style text.
pub fn parse_cells(text: &str) -> Vec<(u32, u32)> {
    let mut out = Vec::new();
    for part in text.split([',', ';']) {
        if let Some(r) = Rect::parse(part) {
            if r.area() <= 32 {
                for rr in r.r1..=r.r2 {
                    for cc in r.c1..=r.c2 {
                        out.push((rr, cc));
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::At;

    fn book(cells: &[(&str, &str)]) -> Workbook {
        let mut wb = Workbook::new("en");
        for (a, v) in cells {
            let (r, c) = crate::addr::parse_cell(a).unwrap();
            wb.set_input(0, r, c, v).unwrap();
        }
        wb.recalc_all();
        wb
    }

    #[test]
    fn goal_seek_linear_and_nonlinear() {
        let wb = book(&[("A1", "1"), ("B1", "=A1*3+4")]);
        let s = goal_seek(&wb, 0, (0, 1), 25.0, (0, 0)).unwrap();
        assert!(s.ok);
        assert!((s.value - 7.0).abs() < 1e-6, "{}", s.value);
        let wb = book(&[("A1", "1"), ("B1", "=A1^2")]);
        let s = goal_seek(&wb, 0, (0, 1), 2.0, (0, 0)).unwrap();
        assert!(s.ok);
        assert!((s.value - 2f64.sqrt()).abs() < 1e-6);
        // Loan payment: rate that makes PMT = -500.
        let wb = book(&[("A1", "0.01"), ("B1", "=PMT(A1/12,60,25000)")]);
        let s = goal_seek(&wb, 0, (0, 1), -500.0, (0, 0)).unwrap();
        assert!(s.ok);
        assert!((s.result.unwrap() + 500.0).abs() < 1e-6);
        // No solution.
        let wb = book(&[("A1", "1"), ("B1", "=A1^2+1")]);
        let s = goal_seek(&wb, 0, (0, 1), 0.0, (0, 0)).unwrap();
        assert!(!s.ok);
        // The real workbook did not change.
        assert_eq!(wb.doc.sheets[0].value(0, 0), &Value::Num(1.0));
        assert!(goal_seek(&wb, 0, (0, 0), 1.0, (0, 1)).is_err());
    }

    #[test]
    fn one_and_two_variable_tables() {
        // Column-oriented: input values A3:A5, formula in B2 reading the input cell D1.
        let mut wb = book(&[("D1", "2"), ("B2", "=D1*10"), ("C2", "=D1+1"), ("A3", "1"), ("A4", "2"), ("A5", "3")]);
        wb.doc.sheet_mut(0).data_tables.push(DataTable { range: Rect::parse("A2:C5").unwrap(), row_input: None, col_input: Some(At { r: 0, c: 3 }) });
        let ch = compute_tables(&mut wb);
        assert_eq!(ch.len(), 6);
        let v = |wb: &Workbook, a: &str| {
            let (r, c) = crate::addr::parse_cell(a).unwrap();
            wb.doc.sheets[0].value(r, c).clone()
        };
        assert_eq!(v(&wb, "B3"), Value::Num(10.0));
        assert_eq!(v(&wb, "B5"), Value::Num(30.0));
        assert_eq!(v(&wb, "C4"), Value::Num(3.0));
        assert_eq!(v(&wb, "D1"), Value::Num(2.0));
        // Two-variable: A10 formula =D1*E1, row values B10:C10 → D1, column values A11:A12 → E1.
        let mut wb = book(&[("D1", "1"), ("E1", "1"), ("A10", "=D1*E1"), ("B10", "2"), ("C10", "3"), ("A11", "5"), ("A12", "7")]);
        wb.doc.sheet_mut(0).data_tables.push(DataTable { range: Rect::parse("A10:C12").unwrap(), row_input: Some(At { r: 0, c: 3 }), col_input: Some(At { r: 0, c: 4 }) });
        compute_tables(&mut wb);
        assert_eq!(v(&wb, "B11"), Value::Num(10.0));
        assert_eq!(v(&wb, "C12"), Value::Num(21.0));
        // Row-oriented: values B20:C20 → D1, formula A21.
        let mut wb = book(&[("D1", "1"), ("A21", "=D1+100"), ("B20", "4"), ("C20", "5")]);
        wb.doc.sheet_mut(0).data_tables.push(DataTable { range: Rect::parse("A20:C21").unwrap(), row_input: Some(At { r: 0, c: 3 }), col_input: None });
        compute_tables(&mut wb);
        assert_eq!(v(&wb, "C21"), Value::Num(105.0));
        assert_eq!(table_text(&wb.doc.sheets[0].data_tables[0]), "=TABLE(D1,)");
    }

    #[test]
    fn summary() {
        let mut wb = book(&[("A1", "10"), ("B1", "=A1*2")]);
        wb.doc.sheet_mut(0).scenarios.push(Scenario { name: "Low".into(), comment: String::new(), cells: vec![At { r: 0, c: 0 }], values: vec!["1".into()] });
        wb.doc.sheet_mut(0).scenarios.push(Scenario { name: "High".into(), comment: String::new(), cells: vec![At { r: 0, c: 0 }], values: vec!["100".into()] });
        let rows = scenario_summary(&wb, 0, &[(0, 1)]);
        assert_eq!(rows[1][2], Value::Str("Low".into()));
        assert_eq!(rows[3], vec![Value::Str("A1".into()), Value::Num(10.0), Value::Num(1.0), Value::Num(100.0)]);
        assert_eq!(rows[5], vec![Value::Str("B1".into()), Value::Num(20.0), Value::Num(2.0), Value::Num(200.0)]);
        assert_eq!(parse_cells("A1, B2:B3"), vec![(0, 0), (1, 1), (2, 1)]);
    }
}
