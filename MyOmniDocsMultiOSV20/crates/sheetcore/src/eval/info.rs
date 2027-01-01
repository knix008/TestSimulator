//! Information functions.

use super::{arity, to_num, Ctx, V};
use crate::addr::{cell_name, col_name};
use crate::formula::Expr;
use crate::tri;
use crate::value::ErrKind;

pub const NAMES: &[&str] = &[
    "ISBLANK", "ISNUMBER", "ISTEXT", "ISNONTEXT", "ISLOGICAL", "ISERROR", "ISERR", "ISNA", "ISREF", "ISEVEN", "ISODD", "ISFORMULA", "NA",
    "TYPE", "ERROR.TYPE", "CELL", "SHEET", "SHEETS", "FORMULATEXT", "N", "INFO",
];

fn is(ctx: &Ctx, args: &[Expr], f: fn(&V) -> bool) -> V {
    if let Some(e) = arity(args, 1, 1) {
        return e;
    }
    ctx.lift_args(args, &|v| V::Bool(f(&v[0])))
}

pub fn call(ctx: &Ctx, name: &str, args: &[Expr]) -> Option<V> {
    if !NAMES.contains(&name) {
        return None;
    }
    Some(dispatch(ctx, name, args))
}

fn dispatch(ctx: &Ctx, name: &str, args: &[Expr]) -> V {
    match name {
        "ISBLANK" => is(ctx, args, |v| matches!(v, V::Empty)),
        "ISNUMBER" => is(ctx, args, |v| matches!(v, V::Num(_))),
        "ISTEXT" => is(ctx, args, |v| matches!(v, V::Str(_))),
        "ISNONTEXT" => is(ctx, args, |v| !matches!(v, V::Str(_))),
        "ISLOGICAL" => is(ctx, args, |v| matches!(v, V::Bool(_))),
        "ISERROR" => is(ctx, args, |v| matches!(v, V::Err(_))),
        "ISERR" => is(ctx, args, |v| matches!(v, V::Err(e) if *e != ErrKind::NA)),
        "ISNA" => is(ctx, args, |v| matches!(v, V::Err(ErrKind::NA))),
        "ISEVEN" | "ISODD" => {
            if let Some(e) = arity(args, 1, 1) {
                return e;
            }
            let odd = name == "ISODD";
            ctx.lift_args(args, &|v| match &v[0] {
                V::Bool(_) => V::Err(ErrKind::Value),
                x => match to_num(x) {
                    Ok(n) => V::Bool(((n.trunc() as i64).rem_euclid(2) == 1) == odd),
                    Err(e) => V::Err(e),
                },
            })
        }
        "ISREF" => V::Bool(matches!(args.first().map(|a| ctx.eval(a)), Some(V::Ref(_) | V::Refs(_)))),
        "ISFORMULA" | "FORMULATEXT" => {
            let r = match args.first().map(|a| ctx.eval(a)) {
                Some(V::Ref(r)) => r,
                Some(V::Err(e)) => return V::Err(e),
                _ => return V::Err(ErrKind::Value),
            };
            let cell = ctx.doc.sheets.get(r.sheet).and_then(|s| s.get(r.rect.r1, r.rect.c1));
            let f = cell.filter(|c| c.formula.is_some());
            if name == "ISFORMULA" {
                V::Bool(f.is_some())
            } else {
                match f {
                    Some(c) => V::Str(c.input.clone()),
                    None => V::Err(ErrKind::NA),
                }
            }
        }
        "NA" => V::Err(ErrKind::NA),
        "TYPE" => {
            let v = args.first().map(|a| ctx.val(a)).unwrap_or(V::Empty);
            V::Num(match v {
                V::Num(_) | V::Empty => 1.0,
                V::Str(_) => 2.0,
                V::Bool(_) => 4.0,
                V::Err(_) => 16.0,
                V::Arr(_) => 64.0,
                V::Lambda(_) => 128.0,
                V::Ref(_) | V::Refs(_) => 1.0,
            })
        }
        "ERROR.TYPE" => match args.first().map(|a| ctx.scalar(a)) {
            Some(V::Err(e)) => V::Num(e.code()),
            _ => V::Err(ErrKind::NA),
        },
        "N" => match args.first().map(|a| ctx.scalar(a)) {
            Some(V::Num(n)) => V::Num(n),
            Some(V::Bool(b)) => V::Num(if b { 1.0 } else { 0.0 }),
            Some(V::Err(e)) => V::Err(e),
            _ => V::Num(0.0),
        },
        "SHEET" => match args.first() {
            None => V::Num(ctx.sheet as f64 + 1.0),
            Some(a) => match ctx.eval(a) {
                V::Ref(r) => V::Num(r.sheet as f64 + 1.0),
                V::Str(s) => match ctx.doc.sheet_index(&s) {
                    Some(i) => V::Num(i as f64 + 1.0),
                    None => V::Err(ErrKind::NA),
                },
                V::Err(e) => V::Err(e),
                _ => V::Err(ErrKind::Value),
            },
        },
        "SHEETS" => match args.first() {
            None => V::Num(ctx.doc.sheets.len() as f64),
            Some(a) => match ctx.eval(a) {
                V::Ref(_) => V::Num(1.0),
                V::Refs(l) => V::Num(l.iter().map(|r| r.sheet).collect::<std::collections::BTreeSet<_>>().len() as f64),
                V::Err(e) => V::Err(e),
                _ => V::Err(ErrKind::Value),
            },
        },
        "CELL" => {
            if let Some(e) = arity(args, 1, 2) {
                return e;
            }
            let what = tri!(ctx.text(&args[0])).to_lowercase();
            let r = match args.get(1).map(|a| ctx.eval(a)) {
                Some(V::Ref(r)) => r,
                Some(V::Err(e)) => return V::Err(e),
                Some(_) => return V::Err(ErrKind::Value),
                None => super::Ref { sheet: ctx.sheet, rect: crate::addr::Rect::cell(ctx.row, ctx.col) },
            };
            let (row, col) = (r.rect.r1, r.rect.c1);
            let sheet = &ctx.doc.sheets[r.sheet];
            let cell = sheet.get(row, col);
            match what.as_str() {
                "address" => V::Str(format!("${}${}", col_name(col), row + 1)),
                "row" => V::Num(row as f64 + 1.0),
                "col" => V::Num(col as f64 + 1.0),
                "contents" => V::from_value(sheet.value(row, col)),
                "type" => V::Str(
                    match cell.map(|c| &c.value) {
                        None | Some(crate::value::Value::Empty) => "b",
                        Some(crate::value::Value::Str(_)) => "l",
                        _ => "v",
                    }
                    .into(),
                ),
                // Empty until the workbook has a file, as "C:\\folder\\[book.xlsx]Sheet1" then.
                "filename" => V::Str(match crate::udf::file() {
                    Some((folder, name)) => format!("{folder}[{name}]{}", sheet.name),
                    None => String::new(),
                }),
                "sheetname" => V::Str(sheet.name.clone()),
                "width" => V::Num((sheet.col_width(col) / 7.0).round()),
                "format" => {
                    let f = cell.map(|c| ctx.styles.num_fmt(c.style)).unwrap_or("General");
                    V::Str(cell_format_code(f))
                }
                "protect" => V::Num(if cell.map(|c| ctx.styles.get(c.style).locked != Some(false)).unwrap_or(true) { 1.0 } else { 0.0 }),
                "prefix" => V::Str(match cell.map(|c| ctx.styles.get(c.style).h_align.clone()) {
                    Some(Some(a)) if a == "center" => "^".into(),
                    Some(Some(a)) if a == "right" => "\"".into(),
                    _ if matches!(cell.map(|c| &c.value), Some(crate::value::Value::Str(_))) => "'".into(),
                    _ => String::new(),
                }),
                "color" | "parentheses" => {
                    let f = cell.map(|c| ctx.styles.num_fmt(c.style)).unwrap_or("General").to_lowercase();
                    let colors = ["[black]", "[blue]", "[cyan]", "[green]", "[magenta]", "[red]", "[white]", "[yellow]", "[color"];
                    let on = match what.as_str() {
                        // A colour of its own for negative numbers.
                        "color" => f.split(';').nth(1).is_some_and(|n| colors.iter().any(|c| n.contains(c))),
                        _ => f.split(';').next().is_some_and(|n| n.contains('(') && !n.contains("_(")),
                    };
                    V::Num(on as u8 as f64)
                }
                _ => V::Err(ErrKind::Value),
            }
        }
        "INFO" => {
            let what = tri!(args.first().map(|a| ctx.text(a)).unwrap_or(Err(ErrKind::Value))).to_lowercase();
            match what.as_str() {
                "numfile" => V::Num(ctx.doc.sheets.len() as f64),
                "recalc" => V::str("Automatic"),
                "system" => V::str("pcdos"),
                "release" => V::str("16.0"),
                "origin" => V::Str(format!("$A:${}", cell_name(0, 0))),
                _ => V::Err(ErrKind::Value),
            }
        }
        _ => V::Err(ErrKind::Name),
    }
}

/// CELL("format") code: G, F0, ,2, C2, P0, S2, D1 …
fn cell_format_code(f: &str) -> String {
    if f == "General" {
        return "G".into();
    }
    if crate::numfmt::is_date_format(f) {
        return if f.contains('h') { "D9".into() } else { "D1".into() };
    }
    let decimals = f.split_once('.').map(|(_, d)| d.chars().take_while(|c| *c == '0').count()).unwrap_or(0);
    let neg = if f.contains(';') { "-" } else { "" };
    if f.contains('%') {
        format!("P{decimals}{neg}")
    } else if f.contains('E') {
        format!("S{decimals}")
    } else if f.contains('$') || f.contains('₩') {
        format!("C{decimals}{neg}")
    } else if f.contains(',') {
        format!(",{decimals}{neg}")
    } else {
        format!("F{decimals}{neg}")
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::testutil::{doc, eval};
    use crate::value::{ErrKind, Value};

    #[test]
    fn info() {
        let wb = doc(&[("A1", "5"), ("A2", "x"), ("A3", "=1/0"), ("A4", "TRUE"), ("B1", "=A1*2")]);
        assert_eq!(eval(&wb, "=ISBLANK(C1)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISNUMBER(A1)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISTEXT(A2)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISNONTEXT(A1)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISLOGICAL(A4)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISERROR(A3)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISERR(NA())"), Value::Bool(false));
        assert_eq!(eval(&wb, "=ISNA(NA())"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISREF(A1)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISREF(5)"), Value::Bool(false));
        assert_eq!(eval(&wb, "=ISEVEN(4)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISODD(-3)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=ISFORMULA(B1)"), Value::Bool(true));
        assert_eq!(eval(&wb, "=FORMULATEXT(B1)"), Value::Str("=A1*2".into()));
        assert_eq!(eval(&wb, "=FORMULATEXT(A1)"), Value::Err(ErrKind::NA));
        assert_eq!(eval(&wb, "=TYPE(A2)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=TYPE({1,2})"), Value::Num(64.0));
        assert_eq!(eval(&wb, "=ERROR.TYPE(A3)"), Value::Num(2.0));
        assert_eq!(eval(&wb, "=N(A4)"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=N(A2)"), Value::Num(0.0));
        assert_eq!(eval(&wb, "=SHEET()"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=SHEETS()"), Value::Num(1.0));
        assert_eq!(eval(&wb, "=CELL(\"address\",B2)"), Value::Str("$B$2".into()));
        assert_eq!(eval(&wb, "=CELL(\"row\",B7)"), Value::Num(7.0));
        assert_eq!(eval(&wb, "=CELL(\"type\",A2)"), Value::Str("l".into()));
        assert_eq!(eval(&wb, "=CELL(\"format\",A1)"), Value::Str("G".into()));
    }
}
