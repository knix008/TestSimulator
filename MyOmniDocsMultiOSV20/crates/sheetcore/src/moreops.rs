//! More ops of `sheet.apply`, beside those of ops.rs and misc/ops.rs.

use crate::model::Cell;
use crate::ops::Effects;
use crate::value::{ErrKind, Value};
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

type Res<T> = Result<T, String>;

pub fn handles(kind: &str) -> bool {
    matches!(kind, "calc" | "changes" | "values" | "links" | "rich")
}

pub const METHODS: &[&str] = &["sheet.calculate", "sheet.file", "sheet.outside", "sheet.outsideData", "sheet.links", "sheet.linkUpdate", "sheet.statistics", "sheet.columnLooks", "sheet.listItems", "sheet.invalid"];

pub fn call_book(method: &str, wb: &mut Workbook, args: &Json) -> Res<Json> {
    let before = wb.doc.clone();
    let styles = wb.styles.list.len();
    match method {
        // Calculates everything; with `again` the outside data is asked for anew.
        "sheet.calculate" => {
            if args.get("again").and_then(Json::as_bool) == Some(true) {
                crate::eval::extra::forget();
            }
            wb.recalc_all();
        }
        // Where the workbook is kept: { path } or { name }, neither for one without a file yet. Only CELL("filename") reads it.
        "sheet.file" => {
            let path = ["path", "name"].iter().find_map(|k| args.get(*k).and_then(Json::as_str)).filter(|p| !p.is_empty());
            let file = path.map(|p| p.split_at(p.rfind(['/', '\\']).map_or(0, |i| i + 1))).map(|(folder, name)| (folder.to_string(), name.to_string()));
            if wb.file == file {
                return Ok(Json::Null);
            }
            wb.file = file;
            let asks: Vec<_> = (0..wb.doc.sheets.len())
                .flat_map(|si| wb.doc.sheets[si].cells.iter().filter(|(_, c)| c.formula.is_some() && c.input.to_uppercase().contains("CELL(")).map(move |(&(r, c), _)| (si, r, c)).collect::<Vec<_>>())
                .collect();
            if asks.is_empty() {
                return Ok(Json::Null);
            }
            wb.recalc(&asks);
        }
        "sheet.outside" => return Ok(crate::eval::extra::wants().into_iter().map(|(k, q)| json!([k, q])).collect()),
        // The answers to questions of formulas: { kind, key, text } or { kind, key, error }.
        "sheet.outsideData" => {
            for a in args.get("answers").and_then(Json::as_array).into_iter().flatten() {
                let (Some(kind), Some(key)) = (text(a, "kind"), text(a, "key")) else { continue };
                let got = match text(a, "text") {
                    Some(t) => Ok(t.to_string()),
                    None => Err(text(a, "error").and_then(ErrKind::parse).unwrap_or(ErrKind::Value)),
                };
                crate::eval::extra::answer(kind, key, got);
            }
            wb.recalc_all();
        }
        "sheet.statistics" => return Ok(crate::view::statistics(&wb.doc)),
        // The colours and icons in a filter's column: { sheet, range (without the header), col }.
        "sheet.columnLooks" => {
            let r = args.get("range").and_then(crate::addr::rect_from_json).ok_or("missing range")?;
            let c = args.get("col").and_then(Json::as_u64).ok_or("missing col")? as u32;
            return Ok(crate::filters::column_looks(wb, sheet_of(wb, args)?, r, c));
        }
        // What the list of a validated cell offers: { sheet, r, c }.
        "sheet.listItems" => {
            let si = sheet_of(wb, args)?;
            let at = |k: &str| args.get(k).and_then(Json::as_u64).map(|v| v as u32).ok_or(format!("missing {k}"));
            let (r, c) = (at("r")?, at("c")?);
            let v = wb.doc.sheets[si].validation.iter().find(|v| v.kind == "list" && v.range.contains(r, c));
            return Ok(v.map_or(Json::Null, |v| json!(crate::validity::items(wb, si, v, r, c))));
        }
        // The cells whose value its validation would refuse.
        "sheet.invalid" => {
            let si = sheet_of(wb, args)?;
            return Ok(crate::validity::broken(wb, si).into_iter().map(|(r, c)| json!({ "r": r, "c": c })).collect());
        }
        "sheet.links" => return Ok(crate::links::list(&wb.doc)),
        // Reads a linked workbook anew: { book, target?, name, data }.
        "sheet.linkUpdate" => {
            let data = crate::util::unb64(text(args, "data").ok_or("missing data")?)?;
            crate::links::update(wb, text(args, "book").ok_or("missing book")?, text(args, "target"), text(args, "name").unwrap_or("book.xlsx"), &data)?;
            wb.push_undo("Links", before.clone());
            wb.recalc_all();
        }
        other => return Err(format!("unknown method: {other}")),
    }
    Ok(crate::json::delta(wb, &before, styles, None, false))
}

fn sheet_of(wb: &Workbook, op: &Json) -> Res<usize> {
    let s = op.get("sheet").and_then(Json::as_u64).map_or(wb.doc.active, |v| v as usize);
    if s < wb.doc.sheets.len() { Ok(s) } else { Err(format!("no sheet {s}")) }
}

fn text<'a>(op: &'a Json, k: &str) -> Option<&'a str> {
    op.get(k).and_then(Json::as_str)
}

/// How a value is typed in.
pub fn input_of(v: &Value) -> String {
    match v {
        Value::Empty => String::new(),
        Value::Num(n) => crate::value::num_text(*n),
        Value::Str(s) => match crate::numfmt::parse_input(s, 2000) {
            crate::numfmt::Parsed::Text(_) if !s.starts_with(['=', '\'']) => s.clone(),
            _ => format!("'{s}"),
        },
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        Value::Err(e) => e.text().into(),
    }
}

/// A formula cell becomes the value it shows; a spilled array leaves its values in its cells.
pub fn to_value(wb: &mut Workbook, si: usize, r: u32, c: u32) {
    let s = wb.doc.sheet_mut(si);
    let Some((h, w)) = s.get(r, c).filter(|x| x.formula.is_some()).map(|x| x.spill_size.unwrap_or((1, 1))) else { return };
    for rr in r..r + h {
        for cc in c..c + w {
            let Some(cell) = s.cells.get_mut(&(rr, cc)) else { continue };
            if (rr, cc) != (r, c) && cell.spill_from != Some((r, c)) {
                continue;
            }
            *cell = Cell { input: input_of(&cell.value), formula: None, spill_from: None, spill_size: None, ..std::mem::take(cell) };
        }
    }
    wb.invalidate();
}

pub fn apply_op(wb: &mut Workbook, kind: &str, op: &Json, fx: &mut Effects) -> Res<()> {
    match kind {
        // Calculation settings: the given ones change, the rest stay.
        "changes" => crate::changes::apply(wb, op, fx)?,
        "calc" => {
            let mut now = serde_json::to_value(crate::misc::calc(&wb.doc)).map_err(|e| e.to_string())?;
            let set = op.get("calc").and_then(Json::as_object).ok_or("missing calc")?;
            for (k, v) in set {
                now[k] = v.clone();
            }
            let c: crate::misc::Calc = serde_json::from_value(now).map_err(|e| format!("bad calc: {e}"))?;
            if !["auto", "autoNoTable", "manual"].contains(&c.mode.as_str()) {
                return Err(format!("bad calc: {}", c.mode));
            }
            if c.as_shown && !crate::misc::calc(&wb.doc).as_shown {
                round_constants(wb);
            }
            crate::misc::book_mut(&mut wb.doc).calc = (c != crate::misc::Calc::default()).then_some(c);
            fx.full = true;
        }
        "rich" => {
            let si = sheet_of(wb, op)?;
            let at = |k: &str| op.get(k).and_then(Json::as_u64).map(|v| v as u32).ok_or(format!("missing {k}"));
            let (r, c) = (at("r")?, at("c")?);
            crate::looks::set_runs(wb.doc.sheet_mut(si), r, c, op.get("runs").unwrap_or(&json!([])))?;
            fx.changed.push((si, r, c));
        }
        // Formulas in the ranges become their values.
        "values" => {
            let si = sheet_of(wb, op)?;
            let list = op.get("ranges").and_then(Json::as_array).ok_or("missing ranges")?;
            let mut cells = Vec::new();
            for r in list {
                let r = crate::addr::rect_from_json(r).ok_or("bad range")?;
                cells.extend(wb.doc.sheets[si].cells_in(r).filter(|(_, _, c)| c.formula.is_some()).map(|(r, c, _)| (r, c)));
            }
            for (r, c) in cells {
                to_value(wb, si, r, c);
                fx.changed.push((si, r, c));
            }
            fx.full = true;
        }
        // Linked workbooks: break one, or point it somewhere else.
        "links" => {
            let book = text(op, "book").ok_or("missing book")?.to_string();
            match text(op, "target") {
                Some(t) => crate::links::change_source(wb, &book, t),
                None => crate::links::break_link(wb, &book),
            }
            fx.full = true;
        }
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

/// "Precision as displayed" changes the typed numbers for good.
fn round_constants(wb: &mut Workbook) {
    for si in 0..wb.doc.sheets.len() {
        let mut hits = Vec::new();
        for (&k, cell) in &wb.doc.sheets[si].cells {
            if let (Value::Num(n), None, None) = (&cell.value, &cell.formula, &cell.spill_from) {
                let x = crate::numfmt::as_shown(*n, wb.styles.num_fmt(cell.style));
                if x != *n {
                    hits.push((k, x));
                }
            }
        }
        let s = wb.doc.sheet_mut(si);
        for (k, x) in hits {
            if let Some(c) = s.cells.get_mut(&k) {
                c.value = Value::Num(x);
                c.input = crate::value::num_text(x);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value as Json};

    #[test]
    fn the_name_of_the_file() {
        let b = crate::api::call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let cell = |d: &Json| d["cells"].as_array().unwrap().iter().find(|x| x["r"] == 0 && x["c"] == 0).unwrap()["v"].clone();
        let d = crate::api::call("sheet.apply", &json!({ "id": b["id"], "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "=CELL(\"filename\",A1)" }] })).unwrap();
        assert_eq!(cell(&d), "", "it names its own cell, and that is no circle");
        for (path, want) in [("C:\\work\\a.xlsx", "C:\\work\\[a.xlsx]Sheet1"), ("/home/b.ods", "/home/[b.ods]Sheet1"), ("c.xlsx", "[c.xlsx]Sheet1")] {
            let d = crate::api::call("sheet.file", &json!({ "id": b["id"], "path": path })).unwrap();
            assert_eq!(cell(&d), want);
            assert!(crate::api::call("sheet.file", &json!({ "id": b["id"], "path": path })).unwrap().is_null(), "nothing new");
        }
    }
}
