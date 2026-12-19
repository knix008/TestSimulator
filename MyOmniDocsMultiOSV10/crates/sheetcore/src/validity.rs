//! Data validation: what a rule lets into a cell, the items of its list, and the cells that break the rules.
//!
//! Beside its own fields a rule has in `extra`: `errorStyle` ("stop" | "warning" | "information"), `errorTitle`,
//! `promptTitle`, `noDropdown` (a list without its button), `noError` and `noPrompt` (the messages stay away).

use crate::addr::Rect;
use crate::eval::{Ctx, V};
use crate::formula::{self, adjust::offset_relative};
use crate::model::Validation;
use crate::numfmt;
use crate::value::Value;
use crate::workbook::Workbook;

/// Between the parts of a refusal that the page shows as a question.
pub const SEP: char = '\u{1f}';

fn word<'a>(v: &'a Validation, k: &str) -> &'a str {
    v.extra.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

pub fn flag(v: &Validation, k: &str) -> bool {
    v.extra.get(k).and_then(|x| x.as_bool()) == Some(true)
}

/// A text of a rule ("10", "=A1+1") for the cell: formulas are written for the first cell of the range.
fn value_of(wb: &Workbook, si: usize, v: &Validation, r: u32, c: u32, text: &str, list: bool) -> V {
    match text.strip_prefix('=').map(formula::parse) {
        Some(Ok(mut e)) => {
            offset_relative(&mut e, r as i64 - v.range.r1 as i64, c as i64 - v.range.c1 as i64);
            let ctx = Ctx::new(&wb.doc, &wb.styles, si, r, c, wb.now(), wb.seed);
            if list { V::Arr(std::rc::Rc::new(ctx.to_arr(ctx.eval(&e)))) } else { ctx.scalar(&e) }
        }
        Some(Err(_)) => V::Empty,
        None => numfmt::parse_number_text(text, wb.this_year()).map_or_else(|| V::Str(text.into()), |(n, _)| V::Num(n)),
    }
}

/// The items of a list rule, for the cell that has it.
pub fn items(wb: &Workbook, si: usize, v: &Validation, r: u32, c: u32) -> Vec<String> {
    if !v.list.is_empty() {
        return v.list.clone();
    }
    let Some(src) = v.values.first() else { return Vec::new() };
    if !src.starts_with('=') && Rect::parse(src).is_none() {
        return src.split(',').map(|s| s.trim().to_string()).collect();
    }
    let text = if src.starts_with('=') { src.clone() } else { format!("={src}") };
    // The items read as their cells show them.
    if let Some((sheet, rect)) = formula::parse(&text[1..]).ok().and_then(|mut e| {
        offset_relative(&mut e, r as i64 - v.range.r1 as i64, c as i64 - v.range.c1 as i64);
        match Ctx::new(&wb.doc, &wb.styles, si, r, c, wb.now(), wb.seed).eval(&e) {
            V::Ref(x) => Some((x.sheet, x.rect)),
            _ => None,
        }
    }) {
        let s = &wb.doc.sheets[sheet];
        let rect = crate::ops::clip_to_used(s, rect);
        return s.cells_in(rect).filter(|(_, _, x)| !x.value.is_empty()).map(|(_, _, x)| numfmt::format(&x.value, wb.styles.num_fmt(x.style)).text).collect();
    }
    match value_of(wb, si, v, r, c, &text, true) {
        V::Arr(a) => a.data.iter().filter(|x| !x.is_empty()).map(|x| crate::eval::to_str(x).unwrap_or_default()).collect(),
        V::Empty => Vec::new(),
        x => vec![crate::eval::to_str(&x).unwrap_or_default()],
    }
}

fn op_holds(op: &str, x: f64, a: Option<f64>, b: Option<f64>) -> bool {
    let Some(a) = a else { return true };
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

/// Whether a rule allows a value in a cell; `shown` is the text typed or displayed.
fn allows(wb: &Workbook, si: usize, v: &Validation, r: u32, c: u32, value: &Value, shown: &str) -> bool {
    if value.is_empty() {
        return v.allow_blank;
    }
    let number = value.as_num().filter(|_| matches!(value, Value::Num(_)));
    let bound = |i: usize| v.values.get(i).and_then(|t| crate::eval::to_num(&value_of(wb, si, v, r, c, t, false)).ok());
    let op = v.op.as_deref().unwrap_or("between");
    match v.kind.as_str() {
        "list" => {
            let t = shown.trim().to_lowercase();
            let plain = value.plain_text().to_lowercase();
            items(wb, si, v, r, c).iter().map(|i| i.to_lowercase()).any(|i| i == t || i == plain || number.is_some() && numfmt::parse_number_text(&i, 2000).map(|x| x.0) == number)
        }
        "whole" => number.is_some_and(|x| x.fract() == 0.0 && op_holds(op, x, bound(0), bound(1))),
        "decimal" | "date" | "time" => number.is_some_and(|x| op_holds(op, x, bound(0), bound(1))),
        "textLength" => op_holds(op, value.plain_text().chars().count() as f64, bound(0), bound(1)),
        "custom" => {
            let Some(Ok(mut e)) = v.values.first().map(|f| formula::parse(f.strip_prefix('=').unwrap_or(f))) else { return true };
            offset_relative(&mut e, r as i64 - v.range.r1 as i64, c as i64 - v.range.c1 as i64);
            // As if the value were already there.
            let mut probe = wb.doc.clone();
            probe.sheet_mut(si).cell_mut(r, c).value = value.clone();
            matches!(crate::eval::to_bool(&Ctx::new(&probe, &wb.styles, si, r, c, wb.now(), wb.seed).scalar(&e)), Ok(true))
        }
        _ => true,
    }
}

/// Checks typed input. `sure`: the person has seen a warning and wants it all the same.
pub fn check(wb: &Workbook, si: usize, r: u32, c: u32, input: &str, sure: bool) -> Result<(), String> {
    for v in wb.doc.sheets[si].validation.iter().filter(|v| v.range.contains(r, c) && !flag(v, "noError")) {
        let style = Some(word(v, "errorStyle")).filter(|s| !s.is_empty()).unwrap_or("stop");
        if input.starts_with('=') || sure && style != "stop" {
            continue;
        }
        let value = match numfmt::parse_input(input, wb.this_year()) {
            _ if input.is_empty() => Value::Empty,
            numfmt::Parsed::Num(n, _) => Value::Num(n),
            numfmt::Parsed::Bool(b) => Value::Bool(b),
            numfmt::Parsed::Err(e) => Value::Err(e),
            numfmt::Parsed::Text(t) => Value::Str(t),
        };
        if allows(wb, si, v, r, c, &value, input) {
            continue;
        }
        let title = word(v, "errorTitle");
        return Err(if style == "stop" && title.is_empty() {
            format!("invalid: {}", if v.error.is_empty() { "the value does not match the data validation rule" } else { &v.error })
        } else {
            format!("validation{SEP}{style}{SEP}{title}{SEP}{}", v.error)
        });
    }
    Ok(())
}

/// The cells of a sheet whose values break its rules, at most 1,000.
pub fn broken(wb: &Workbook, si: usize) -> Vec<(u32, u32)> {
    let sheet = &wb.doc.sheets[si];
    let mut out = Vec::new();
    for v in &sheet.validation {
        let area = crate::ops::clip_to_used(sheet, v.range);
        let empty = !v.allow_blank && area.area() <= 100_000;
        let cells: Vec<(u32, u32)> =
            if empty { (area.r1..=area.r2).flat_map(|r| (area.c1..=area.c2).map(move |c| (r, c))).collect() } else { sheet.cells_in(area).map(|(r, c, _)| (r, c)).collect() };
        for (r, c) in cells {
            let shown = sheet.get(r, c).map(|x| numfmt::format(&x.value, wb.styles.num_fmt(x.style)).text).unwrap_or_default();
            if !out.contains(&(r, c)) && !allows(wb, si, v, r, c, sheet.value(r, c), &shown) {
                out.push((r, c));
                if out.len() == 1000 {
                    return out;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn run(wb: &mut Workbook, op: serde_json::Value) -> Result<(), String> {
        crate::ops::apply(wb, &[op]).map(|_| ())
    }

    #[test]
    fn warnings_can_be_overruled() {
        let mut wb = Workbook::new("en");
        run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":{"r1":0,"c1":0,"r2":4,"c2":0},"type":"whole","op":"less","values":["=$B$1"],"errorStyle":"warning","errorTitle":"Too much","error":"Think"}})).unwrap();
        run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":1,"input":"10"})).unwrap();
        let e = run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"12"})).unwrap_err();
        assert_eq!(e.split(SEP).collect::<Vec<_>>(), ["validation", "warning", "Too much", "Think"]);
        run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":0,"input":"12","sure":true})).unwrap();
        run(&mut wb, json!({"op":"set","sheet":0,"r":1,"c":0,"input":"9"})).unwrap();
        assert_eq!(broken(&wb, 0), [(0, 0)]);
    }

    #[test]
    fn lists_read_their_cells_relative_and_as_shown() {
        let mut wb = Workbook::new("en");
        run(&mut wb, json!({"op":"setMany","sheet":0,"r":0,"c":3,"rows":[["x","2024-01-05"],["y","7"]]})).unwrap();
        // For B1 the list is D1:D2, for C1 it is E1:E2.
        run(&mut wb, json!({"op":"validation","sheet":0,"index":null,"rule":{"range":{"r1":0,"c1":1,"r2":0,"c2":2},"type":"list","values":["=D1:D2"],"noDropdown":true}})).unwrap();
        let v = &wb.doc.sheets[0].validation[0];
        assert_eq!(items(&wb, 0, v, 0, 1), ["x", "y"]);
        assert_eq!(items(&wb, 0, v, 0, 2), ["2024-01-05", "7"]);
        run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":2,"input":"7"})).unwrap();
        run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":2,"input":"2024-01-05"})).unwrap();
        assert!(run(&mut wb, json!({"op":"set","sheet":0,"r":0,"c":2,"input":"x"})).is_err());
    }
}
