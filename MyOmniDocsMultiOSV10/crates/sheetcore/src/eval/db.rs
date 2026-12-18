//! Database functions: DSUM, DAVERAGE, DCOUNT, DCOUNTA, DGET, DMAX, DMIN, DPRODUCT, DSTDEV, DSTDEVP,
//! DVAR and DVARP.
//!
//! `database` is a range whose first row holds the field names. `field` is a field name (case is
//! ignored) or a 1-based column number; DCOUNT and DCOUNTA may leave it out to count records.
//! `criteria` is a range whose first row holds field names and whose other rows hold conditions:
//! conditions on one row must all hold (AND), and a record matches when any row holds (OR). An empty
//! condition cell matches everything. A plain text condition such as `Ap` matches text that begins
//! with it (like `Ap*`); `=Ap` matches exactly; `>10`, `<>x`, wildcards and so on work as in COUNTIF.
//! A condition under a heading that is not a field of the database is a computed condition: its
//! TRUE / FALSE value applies to every record.

use super::criteria::Criteria;
use super::stats::var;
use super::{Arr, Ctx, V};
use crate::formula::Expr;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &["DAVERAGE", "DCOUNT", "DCOUNTA", "DGET", "DMAX", "DMIN", "DPRODUCT", "DSTDEV", "DSTDEVP", "DSUM", "DVAR", "DVARP"];

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    if args.len() != 3 {
        return Some(V::Err(ErrKind::Value));
    }
    Some(run(ctx, name, args).unwrap_or_else(V::Err))
}

fn header_text(v: &V) -> String {
    match v {
        V::Str(s) => s.trim().to_lowercase(),
        V::Num(n) => crate::value::num_text(*n).to_lowercase(),
        V::Bool(b) => if *b { "true".into() } else { "false".into() },
        _ => String::new(),
    }
}

/// Text conditions without an operator match by prefix.
fn condition(v: &V) -> Criteria {
    let c = Criteria::parse(v);
    if let (V::Str(s), Criteria::Text(std::cmp::Ordering::Equal, false, pat)) = (v, &c) {
        if !s.starts_with(['=', '<', '>']) && !pat.ends_with('*') {
            return Criteria::parse(&V::Str(format!("{s}*")));
        }
    }
    c
}

fn run(ctx: &Ctx, name: &str, args: &[Expr]) -> Result<V, ErrKind> {
    let dbv = ctx.eval(&args[0]);
    if let V::Err(e) = dbv {
        return Err(e);
    }
    let db: Arr = ctx.to_arr(dbv);
    if db.rows < 1 || db.cols < 1 {
        return Err(ErrKind::Value);
    }
    let heads: Vec<String> = db.row(0).iter().map(header_text).collect();
    let fieldv = ctx.val(&args[1]);
    let field: Option<usize> = match &fieldv {
        V::Err(e) => return Err(*e),
        V::Empty if matches!(name, "DCOUNT" | "DCOUNTA") => None,
        V::Num(n) => {
            let i = n.trunc() as i64;
            if i < 1 || i as usize > db.cols {
                return Err(ErrKind::Value);
            }
            Some(i as usize - 1)
        }
        V::Bool(_) | V::Empty => return Err(ErrKind::Value),
        other => {
            let t = header_text(other);
            Some(heads.iter().position(|h| *h == t).ok_or(ErrKind::Value)?)
        }
    };
    let crv = ctx.eval(&args[2]);
    if let V::Err(e) = crv {
        return Err(e);
    }
    let cr = ctx.to_arr(crv);
    if cr.rows < 1 {
        return Err(ErrKind::Value);
    }
    // Each criteria row: list of (database column or None for computed, condition, raw value).
    let mut rows: Vec<Vec<(Option<usize>, Criteria, V)>> = Vec::new();
    for r in 1..cr.rows {
        let mut conds = Vec::new();
        for c in 0..cr.cols {
            let v = cr.get(r, c).clone();
            if v.is_empty() || matches!(&v, V::Str(s) if s.is_empty()) {
                continue;
            }
            let h = header_text(cr.get(0, c));
            let col = heads.iter().position(|x| *x == h);
            conds.push((col, condition(&v), v));
        }
        rows.push(conds);
    }
    let matches = |rec: usize| -> bool {
        if rows.is_empty() {
            return true;
        }
        rows.iter().any(|conds| {
            conds.iter().all(|(col, crit, raw)| match col {
                Some(c) => crit.matches(db.get(rec, *c)),
                None => match raw {
                    V::Bool(b) => *b,
                    V::Num(n) => *n != 0.0,
                    _ => false,
                },
            })
        })
    };
    let recs: Vec<usize> = (1..db.rows).filter(|&r| matches(r)).collect();
    let Some(f) = field else {
        // DCOUNT / DCOUNTA without a field: count matching records.
        return Ok(V::Num(recs.len() as f64));
    };
    let vals: Vec<V> = recs.iter().map(|&r| db.get(r, f).clone()).collect();
    if name == "DGET" {
        return match vals.len() {
            0 => Err(ErrKind::Value),
            1 => Ok(match &vals[0] {
                V::Empty => V::Num(0.0),
                v => v.clone(),
            }),
            _ => Err(ErrKind::Num),
        };
    }
    if name == "DCOUNTA" {
        return Ok(V::Num(vals.iter().filter(|v| !v.is_empty() && !matches!(v, V::Str(s) if s.is_empty())).count() as f64));
    }
    let nums: Vec<f64> = vals.iter().filter_map(|v| if let V::Num(n) = v { Some(*n) } else { None }).collect();
    let n = nums.len() as f64;
    let r = match name {
        "DCOUNT" => n,
        "DSUM" => nums.iter().sum(),
        "DAVERAGE" => {
            if nums.is_empty() {
                return Err(ErrKind::Div0);
            }
            nums.iter().sum::<f64>() / n
        }
        "DMAX" => nums.iter().cloned().fold(None, |a: Option<f64>, x| Some(a.map_or(x, |a| a.max(x)))).unwrap_or(0.0),
        "DMIN" => nums.iter().cloned().fold(None, |a: Option<f64>, x| Some(a.map_or(x, |a| a.min(x)))).unwrap_or(0.0),
        "DPRODUCT" => {
            if nums.is_empty() {
                0.0
            } else {
                nums.iter().product()
            }
        }
        "DVAR" => var(&nums, true)?,
        "DVARP" => var(&nums, false)?,
        "DSTDEV" => var(&nums, true)?.sqrt(),
        _ => var(&nums, false)?.sqrt(), // DSTDEVP
    };
    Ok(V::Num(r))
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    fn sample() -> crate::workbook::Workbook {
        // The classic orchard table plus a criteria block in H1:J3.
        let mut cells = vec![
            ("A1", "Tree"), ("B1", "Height"), ("C1", "Age"), ("D1", "Yield"), ("E1", "Profit"),
            ("A2", "Apple"), ("B2", "18"), ("C2", "20"), ("D2", "14"), ("E2", "105"),
            ("A3", "Pear"), ("B3", "12"), ("C3", "12"), ("D3", "10"), ("E3", "96"),
            ("A4", "Cherry"), ("B4", "13"), ("C4", "14"), ("D4", "9"), ("E4", "105"),
            ("A5", "Apple"), ("B5", "14"), ("C5", "15"), ("D5", "10"), ("E5", "75"),
            ("A6", "Pear"), ("B6", "9"), ("C6", "8"), ("D6", "8"), ("E6", "76.8"),
            ("A7", "Apple"), ("B7", "8"), ("C7", "9"), ("D7", "6"), ("E7", "45"),
        ];
        cells.extend([
            ("H1", "Tree"), ("I1", "Height"), ("J1", "Height"),
            ("H2", "=\"=Apple\""), ("I2", ">10"), ("J2", "<16"),
            ("H3", "=\"=Pear\""),
        ]);
        doc(&cells)
    }

    fn near(wb: &crate::workbook::Workbook, f: &str, want: f64) {
        match eval(wb, f) {
            Value::Num(x) => assert!((x - want).abs() <= 1e-8 * want.abs().max(1.0), "{f}: {x} != {want}"),
            other => panic!("{f}: {other:?}"),
        }
    }

    #[test]
    fn reference_values() {
        let wb = sample();
        near(&wb, "=DCOUNT(A1:E7,\"Age\",H1:J3)", 3.0);
        near(&wb, "=DCOUNTA(A1:E7,\"Profit\",H1:J3)", 3.0);
        near(&wb, "=DMAX(A1:E7,\"Profit\",H1:J3)", 96.0);
        near(&wb, "=DMIN(A1:E7,\"Profit\",H1:J3)", 75.0);
        near(&wb, "=DAVERAGE(A1:E7,\"Yield\",H1:J3)", 28.0 / 3.0);
        near(&wb, "=DSUM(A1:E7,\"Profit\",H1:H2)", 225.0);
        near(&wb, "=DSUM(A1:E7,5,H1:J3)", 247.8);
        near(&wb, "=DPRODUCT(A1:E7,\"Yield\",H1:J3)", 800.0);
        near(&wb, "=DSTDEV(A1:E7,\"Yield\",H1:H3)", 2.96647939483827);
        near(&wb, "=DSTDEVP(A1:E7,\"Yield\",H1:H3)", 2.65329983228432);
        near(&wb, "=DVAR(A1:E7,\"Yield\",H1:H3)", 8.8);
        near(&wb, "=DVARP(A1:E7,\"Yield\",H1:H3)", 7.04);
        near(&wb, "=DGET(A1:E7,\"Yield\",H1:J2)", 10.0);
        assert_eq!(eval(&wb, "=DGET(A1:E7,\"Yield\",H1:H2)"), Value::Err(ErrKind::Num));
        assert_eq!(eval(&wb, "=DSUM(A1:E7,\"Nope\",H1:H2)"), Value::Err(ErrKind::Value));
        // Field left out: count records.
        near(&wb, "=DCOUNTA(A1:E7,,H1:H3)", 5.0);
        // Prefix text match and an empty criteria row (matches all).
        near(&wb, "=DSUM(A1:E7,\"Height\",A1:A2)", 40.0);
    }
}
