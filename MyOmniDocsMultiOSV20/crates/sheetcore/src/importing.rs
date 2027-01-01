//! Sheets of another workbook put into this one: `importSheets { name, data, at?, sheets? }`. Their looks go to
//! this workbook's list of looks, and sheets, tables and names that are taken here get a free name, which their
//! formulas follow.
use crate::model::DefName;
use crate::ops::{shift_all, Effects};
use crate::tables;
use crate::workbook::Workbook;
use crate::formula::adjust::Shift;
use serde_json::Value as Json;
use std::sync::Arc;

/// `base`, or `base (2)`, `base (3)` … when a sheet of either workbook has it.
fn free_name(wb: &Workbook, other: &Workbook, base: &str) -> String {
    let free = |n: &str| wb.doc.sheet_index(n).is_none() && other.doc.sheet_index(n).is_none();
    // A sheet's name has 31 characters at the most.
    let stem: String = base.chars().take(26).collect();
    (2..).map(|i| format!("{stem} ({i})")).find(|n| free(n)).unwrap_or_else(|| base.to_string())
}

pub fn import(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Result<(), String> {
    let name = op.get("name").and_then(Json::as_str).unwrap_or("book.xlsx");
    let data = crate::util::unb64(op.get("data").and_then(Json::as_str).ok_or("missing data")?)?;
    let lang = wb.lang.clone();
    let mut other = crate::api::load(name, &data, &lang)?;
    let wanted: Option<Vec<usize>> = op.get("sheets").and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_u64).map(|v| v as usize).collect());
    if let Some(list) = &wanted {
        other.doc.sheets = other.doc.sheets.iter().enumerate().filter(|(i, _)| list.contains(i)).map(|(_, s)| s.clone()).collect();
    }
    if other.doc.sheets.is_empty() {
        return Err("no sheet to import".into());
    }
    // Names that are taken here.
    for si in 0..other.doc.sheets.len() {
        let old = other.doc.sheets[si].name.clone();
        if wb.doc.sheet_index(&old).is_some() {
            let new = free_name(wb, &other, &old);
            other.doc.sheet_mut(si).name = new.clone();
            for n in &mut other.doc.names {
                if n.scope.as_deref().is_some_and(|s| s.eq_ignore_ascii_case(&old)) {
                    n.scope = Some(new.clone());
                }
            }
            shift_all(&mut other, &Shift::RenameSheet { old, new });
        }
    }
    for si in 0..other.doc.sheets.len() {
        for ti in 0..other.doc.sheets[si].tables.len() {
            let old = other.doc.sheets[si].tables[ti].name.clone();
            if tables::find(&wb.doc, &old).is_none() && !wb.doc.names.iter().any(|d| d.name.eq_ignore_ascii_case(&old)) {
                continue;
            }
            let base = format!("{old}_");
            let new = (2..).map(|i| format!("{base}{i}")).find(|n| tables::find(&wb.doc, n).is_none() && tables::find(&other.doc, n).is_none()).unwrap_or(old.clone());
            other.doc.sheet_mut(si).tables[ti].name = new.clone();
            tables::rename_refs(&mut other, &old, Some(&new), None);
        }
    }
    // Every look of the other workbook in this one's list.
    let looks: Vec<u32> = other.styles.list.iter().map(|s| wb.styles.add(s.clone())).collect();
    let look = |i: u32| looks.get(i as usize).copied().unwrap_or(0);
    let at = op.get("at").and_then(Json::as_u64).map(|v| v as usize).unwrap_or(wb.doc.sheets.len()).min(wb.doc.sheets.len());
    let n = other.doc.sheets.len();
    for (i, sheet) in other.doc.sheets.iter().enumerate() {
        let mut s = (**sheet).clone();
        for cell in s.cells.values_mut() {
            cell.style = look(cell.style);
        }
        for id in s.col_styles.values_mut().chain(s.row_styles.values_mut()) {
            *id = look(*id);
        }
        // What belongs to the other workbook as a whole stays there.
        s.misc.book = None;
        s.misc.code_name = None;
        wb.doc.sheets.insert(at + i, Arc::new(s));
    }
    // The workbook's own things are kept with its first sheet.
    if at == 0 && wb.doc.sheets.len() > n {
        let book = wb.doc.sheet_mut(n).misc.book.take();
        wb.doc.sheet_mut(0).misc.book = book;
    }
    let taken: Vec<DefName> = other
        .doc
        .names
        .iter()
        .filter(|d| match &d.scope {
            Some(s) => other.doc.sheet_index(s).is_some(),
            None => wb.doc.name(&d.name).is_none() && tables::find(&wb.doc, &d.name).is_none(),
        })
        .cloned()
        .collect();
    wb.doc.names.extend(taken);
    wb.doc.active = at;
    fx.full = true;
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value as Json};

    fn call(m: &str, a: Json) -> Json {
        crate::api::call(m, &a).unwrap()
    }
    fn shown(book: &Json, sheet: usize, r: u32, c: u32) -> Json {
        book["sheets"][sheet]["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap_or(Json::Null)
    }

    #[test]
    fn sheets_of_another_workbook() {
        let other = call("sheet.new", json!({ "lang": "en" }));
        call("sheet.apply", json!({ "id": other["id"], "ops": [
            { "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["Item", "Price"], ["Pen", "2"], ["Ink", "3"]] },
            { "op": "style", "sheet": 0, "ranges": [{ "r1": 0, "c1": 0, "r2": 0, "c2": 1 }], "patch": { "bold": true, "fill": "#ffeeaa" } },
            { "op": "addSheet", "name": "Sum" },
            { "op": "set", "sheet": 1, "r": 0, "c": 0, "input": "=SUM(Sheet1!B2:B3)" },
        ] }));
        let data = call("sheet.save", json!({ "id": other["id"], "format": "xlsx" }));
        let here = call("sheet.new", json!({ "lang": "en" }));
        call("sheet.apply", json!({ "id": here["id"], "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 0, "input": "mine" }] }));
        call("sheet.apply", json!({ "id": here["id"], "ops": [{ "op": "importSheets", "name": "a.xlsx", "data": data, "at": 1 }] }));
        let book = call("sheet.snapshot", json!({ "id": here["id"] }));
        let names: Vec<&str> = book["sheets"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Sheet1", "Sheet1 (2)", "Sum"]);
        assert_eq!(shown(&book, 0, 0, 0)["v"], "mine", "what was here stays");
        assert_eq!(shown(&book, 2, 0, 0)["v"], 5.0, "a formula follows the new name of its sheet: {}", shown(&book, 2, 0, 0));
        let style = shown(&book, 1, 0, 0)["s"].as_u64().unwrap() as usize;
        assert_eq!(book["styles"][style]["bold"], true);
        call("sheet.undo", json!({ "id": here["id"] }));
        assert_eq!(call("sheet.snapshot", json!({ "id": here["id"] }))["sheets"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn only_the_sheets_asked_for() {
        let here = call("sheet.new", json!({ "lang": "en" }));
        let csv = crate::util::b64("a,b\n1,2\n".as_bytes());
        call("sheet.apply", json!({ "id": here["id"], "ops": [{ "op": "importSheets", "name": "list.csv", "data": csv, "sheets": [0] }] }));
        assert_eq!(call("sheet.snapshot", json!({ "id": here["id"] }))["sheets"].as_array().unwrap().len(), 2);
        let none = crate::api::call("sheet.apply", &json!({ "id": here["id"], "ops": [{ "op": "importSheets", "name": "list.csv", "data": crate::util::b64(b"a"), "sheets": [] }] }));
        assert!(none.is_err());
    }
}
