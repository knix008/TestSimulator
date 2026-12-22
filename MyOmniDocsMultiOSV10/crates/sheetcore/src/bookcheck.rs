//! Checking a workbook: looks that lie beyond the cells in use (`sheet.excessFormats`, op `cleanExcess`) and the
//! changes of copies of a workbook merged back into it (`sheet.mergeCopy`).
//!
//! Excess: cells that hold only a look past the last row or column with content, whole-row and whole-column looks
//! past it, and the parts of conditional formats and validations that cover no used cell. Cleaning removes them;
//! what is in use stays as it was.
//!
//! Merging: a copy that recorded its changes (changes.rs) brings the cells its own changes touched; one that did not
//! brings every cell that differs. A change is a conflict when this workbook changed the same cell since the copy was
//! made (or, without a record, when both hold something different); the page lets the user choose.

use crate::addr::{cell_name, Rect};
use crate::model::Sheet;
use crate::ops::Effects;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, HashSet};

type Res<T> = Result<T, String>;

pub const METHODS: &[&str] = &["sheet.excessFormats", "sheet.mergeCopy"];

pub fn handles(kind: &str) -> bool {
    kind == "cleanExcess"
}

/// The cells in use: the last row and column with content (or a merge), as (rows, cols).
fn used(s: &Sheet) -> (u32, u32) {
    let (mut rows, mut cols) = (0, 0);
    for (&(r, c), cell) in &s.cells {
        if !cell.is_bare() || cell.rich.is_some() {
            rows = rows.max(r + 1);
            cols = cols.max(c + 1);
        }
    }
    for m in s.merges.iter().chain(s.tables.iter().map(|t| &t.range)).chain(s.pivots.iter().filter_map(|p| p.range.as_ref())) {
        rows = rows.max(m.r2 + 1);
        cols = cols.max(m.c2 + 1);
    }
    (rows, cols)
}

/// The part of an area inside the used cells (None: nothing).
fn clip(a: Rect, rows: u32, cols: u32) -> Option<Rect> {
    (rows > 0 && cols > 0 && a.r1 < rows && a.c1 < cols).then(|| Rect::new(a.r1, a.c1, a.r2.min(rows - 1), a.c2.min(cols - 1)))
}

/// What is beyond the used cells of one sheet.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Excess {
    pub cells: usize,
    pub rows: usize,
    pub cols: usize,
    pub rules: usize,
    pub validations: usize,
    /// The farthest formatted cell (last row, last column), past the used ones.
    pub reach: Option<(u32, u32)>,
}

impl Excess {
    pub fn total(&self) -> usize {
        self.cells + self.rows + self.cols + self.rules + self.validations
    }
}

pub fn excess(s: &Sheet) -> Excess {
    let (rows, cols) = used(s);
    let past = |r: u32, c: u32| r >= rows || c >= cols;
    let mut x = Excess::default();
    let mut reach = (rows.saturating_sub(1), cols.saturating_sub(1));
    for (&(r, c), cell) in &s.cells {
        if past(r, c) && cell.is_bare() && cell.rich.is_none() && cell.style != 0 {
            x.cells += 1;
            reach = (reach.0.max(r), reach.1.max(c));
        }
    }
    x.rows = s.row_styles.keys().filter(|&&r| r >= rows).count();
    x.cols = s.col_styles.keys().filter(|&&c| c >= cols).count();
    x.rules = s.conditional.iter().filter(|rule| rule.areas().any(|a| clip(a, rows, cols) != Some(a))).count();
    x.validations = s.validation.iter().filter(|v| clip(v.range, rows, cols) != Some(v.range)).count();
    if x.cells > 0 {
        x.reach = Some(reach);
    }
    x
}

/// Removes what is beyond the used cells; true when anything went.
pub fn clean(s: &mut Sheet) -> bool {
    let before = excess(s);
    if before.total() == 0 {
        return false;
    }
    let (rows, cols) = used(s);
    s.cells.retain(|&(r, c), cell| !(r >= rows || c >= cols) || !cell.is_bare() || cell.rich.is_some());
    s.row_styles.retain(|&r, _| r < rows);
    s.col_styles.retain(|&c, _| c < cols);
    s.conditional.retain_mut(|rule| rule.map_areas(|a| clip(a, rows, cols)));
    s.validation.retain_mut(|v| match clip(v.range, rows, cols) {
        Some(a) => {
            v.range = a;
            true
        }
        None => false,
    });
    true
}

pub fn apply_op(wb: &mut Workbook, op: &Json, fx: &mut Effects) -> Res<()> {
    let only = op.get("sheet").and_then(Json::as_u64).map(|v| v as usize);
    if only.is_some_and(|i| i >= wb.doc.sheets.len()) {
        return Err("no such sheet".into());
    }
    let mut n = 0;
    for i in 0..wb.doc.sheets.len() {
        if only.is_some_and(|o| o != i) || excess(&wb.doc.sheets[i]).total() == 0 {
            continue;
        }
        if wb.doc.sheets[i].protection.is_some() {
            return Err("protected:format".into());
        }
        if clean(wb.doc.sheet_mut(i)) {
            n += 1;
        }
    }
    fx.full = true;
    fx.count = Some(n);
    Ok(())
}

fn excess_json(wb: &Workbook) -> Json {
    let sheets: Vec<Json> = wb
        .doc
        .sheets
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let x = excess(s);
            let (rows, cols) = used(s);
            json!({ "sheet": i, "name": s.name, "used": (rows > 0 && cols > 0).then(|| Rect::new(0, 0, rows - 1, cols - 1).a1()),
                "cells": x.cells, "rows": x.rows, "cols": x.cols, "rules": x.rules, "validations": x.validations,
                "reach": x.reach.map(|(r, c)| cell_name(r, c)), "total": x.total() })
        })
        .collect();
    let total: u64 = sheets.iter().map(|s| s["total"].as_u64().unwrap_or(0)).sum();
    json!({ "sheets": sheets, "total": total })
}

// ───────────────────────── merging copies

/// One cell to merge.
#[derive(Debug, Clone, PartialEq)]
pub struct Merge {
    pub sheet: usize,
    pub r: u32,
    pub c: u32,
    pub mine: String,
    pub theirs: String,
    pub base: Option<String>,
    pub conflict: bool,
    pub author: String,
}

fn input(s: &Sheet, r: u32, c: u32) -> String {
    s.get(r, c).map(|x| x.input.clone()).unwrap_or_default()
}

type Key = (String, String, u32, u32, String, String, String);

/// What the copy changed: from its record of changes when it has one (`true`), else from its cells.
pub fn merge_list(mine: &Workbook, copy: &Workbook) -> (Vec<Merge>, bool) {
    let ours: HashSet<Key> = crate::changes::of(&mine.doc)
        .map(|c| c.list.iter().map(|x| (x.kind.clone(), x.sheet.clone(), x.r, x.c, x.old.clone(), x.new.clone(), x.author.clone())).collect())
        .unwrap_or_default();
    let theirs: Vec<&crate::changes::Change> = crate::changes::of(&copy.doc)
        .map(|c| c.list.iter().filter(|x| x.kind == "cell" && x.state != "rejected" && !ours.contains(&(x.kind.clone(), x.sheet.clone(), x.r, x.c, x.old.clone(), x.new.clone(), x.author.clone()))).collect())
        .unwrap_or_default();
    let mut out = Vec::new();
    let recorded = crate::changes::of(&copy.doc).is_some_and(|c| !c.list.is_empty());
    if recorded {
        // The first change of each cell says what it was before: the base.
        let mut first: BTreeMap<(usize, u32, u32), (&str, &str)> = BTreeMap::new();
        for x in &theirs {
            let (Some(si), Some(_)) = (mine.doc.sheet_index(&x.sheet), copy.doc.sheet_index(&x.sheet)) else { continue };
            first.entry((si, x.r, x.c)).or_insert((x.old.as_str(), x.author.as_str()));
        }
        for ((si, r, c), (base, author)) in first {
            let name = &mine.doc.sheets[si].name;
            let Some(ci) = copy.doc.sheet_index(name) else { continue };
            let now = input(&mine.doc.sheets[si], r, c);
            let then = input(&copy.doc.sheets[ci], r, c);
            if now == then {
                continue;
            }
            out.push(Merge { sheet: si, r, c, conflict: now != base, mine: now, theirs: then, base: Some(base.to_string()), author: author.to_string() });
        }
        return (out, true);
    }
    for (si, s) in mine.doc.sheets.iter().enumerate() {
        let Some(ci) = copy.doc.sheet_index(&s.name) else { continue };
        let other = &copy.doc.sheets[ci];
        let keys: std::collections::BTreeSet<(u32, u32)> = s.cells.keys().chain(other.cells.keys()).copied().collect();
        for (r, c) in keys {
            let (now, then) = (input(s, r, c), input(other, r, c));
            if now == then {
                continue;
            }
            out.push(Merge { sheet: si, r, c, conflict: !now.is_empty(), mine: now, theirs: then, base: None, author: String::new() });
        }
    }
    (out, false)
}

fn merge_json(wb: &Workbook, args: &Json) -> Res<Json> {
    let data = crate::util::unb64(args.get("data").and_then(Json::as_str).ok_or("missing data")?)?;
    let name = args.get("name").and_then(Json::as_str).unwrap_or("copy.xlsx");
    let copy = crate::api::load(name, &data, &wb.lang)?;
    let (list, recorded) = merge_list(wb, &copy);
    Ok(json!({
        "from": if recorded { "changes" } else { "cells" },
        "items": list.iter().take(20000).map(|m| json!({ "sheet": m.sheet, "sheetName": wb.doc.sheets[m.sheet].name, "r": m.r, "c": m.c, "cell": cell_name(m.r, m.c),
            "mine": m.mine, "theirs": m.theirs, "base": m.base, "conflict": m.conflict, "author": m.author })).collect::<Vec<_>>(),
        "count": list.len(),
    }))
}

pub fn call_book(method: &str, wb: &mut Workbook, args: &Json) -> Res<Json> {
    match method {
        "sheet.excessFormats" => Ok(excess_json(wb)),
        "sheet.mergeCopy" => merge_json(wb, args),
        other => Err(format!("unknown method: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use crate::api::call;
    use serde_json::{json, Value as Json};

    fn new() -> u64 {
        call("sheet.new", &json!({ "lang": "en" })).unwrap()["id"].as_u64().unwrap()
    }
    fn apply(id: u64, ops: Json) -> Json {
        call("sheet.apply", &json!({ "id": id, "label": "t", "ops": ops })).unwrap()
    }

    #[test]
    fn finds_and_cleans_looks_past_the_used_cells() {
        let id = new();
        apply(id, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "1"], ["b", "2"]] },
            { "op": "style", "sheet": 0, "ranges": [{ "r1": 0, "c1": 0, "r2": 499, "c2": 3 }], "patch": { "fill": "#ffff00" } },
            { "op": "conditional", "sheet": 0, "index": null, "rule": { "range": { "r1": 0, "c1": 1, "r2": 999, "c2": 1 }, "type": "dataBar" } },
            { "op": "conditional", "sheet": 0, "index": null, "rule": { "range": { "r1": 600, "c1": 0, "r2": 700, "c2": 0 }, "type": "dataBar" } },
            { "op": "validation", "sheet": 0, "index": null, "rule": { "range": { "r1": 0, "c1": 0, "r2": 99, "c2": 0 }, "type": "list", "list": ["a", "b"] } }]));
        let x = call("sheet.excessFormats", &json!({ "id": id })).unwrap();
        let s = &x["sheets"][0];
        assert_eq!(s["used"], "A1:B2");
        assert_eq!(s["cells"], 500 * 4 - 4);
        assert_eq!(s["rules"], 2);
        assert_eq!(s["validations"], 1);
        assert_eq!(s["reach"], "D500");
        let d = apply(id, json!([{ "op": "cleanExcess" }]));
        assert_eq!(d["count"], 1);
        let sh = &d["sheets"][0];
        assert_eq!(sh["rows"], 2);
        assert_eq!(sh["cols"], 2);
        assert_eq!(sh["conditional"].as_array().unwrap().len(), 1);
        assert_eq!(sh["conditional"][0]["range"], json!({ "r1": 0, "c1": 1, "r2": 1, "c2": 1 }));
        assert_eq!(sh["validation"][0]["range"]["r2"], 1);
        // The used cells kept their look.
        let a1 = sh["cells"].as_array().unwrap().iter().find(|c| c["r"] == 0 && c["c"] == 0).unwrap();
        let styles = call("sheet.snapshot", &json!({ "id": id })).unwrap()["styles"].clone();
        assert_eq!(styles[a1["s"].as_u64().unwrap() as usize]["fill"], "#ffff00");
        assert_eq!(call("sheet.excessFormats", &json!({ "id": id })).unwrap()["total"], 0);
        // One undo step brings it all back.
        call("sheet.undo", &json!({ "id": id })).unwrap();
        assert!(call("sheet.excessFormats", &json!({ "id": id })).unwrap()["total"].as_u64().unwrap() > 0);
    }

    fn file(id: u64) -> String {
        call("sheet.save", &json!({ "id": id, "format": "xlsx" })).unwrap().as_str().unwrap().to_string()
    }

    #[test]
    fn merges_the_cells_a_copy_changed() {
        // Without a record: every cell that differs; a cell both filled differently is a conflict.
        let id = new();
        apply(id, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "1"], ["b", "2"]] }]));
        let copy = new();
        apply(copy, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "5"], ["b", "2"], ["c", "3"]] }]));
        let m = call("sheet.mergeCopy", &json!({ "id": id, "name": "c.xlsx", "data": file(copy) })).unwrap();
        assert_eq!(m["from"], "cells");
        let items = m["items"].as_array().unwrap();
        assert_eq!(items.len(), 3);
        let b1 = items.iter().find(|x| x["cell"] == "B1").unwrap();
        assert_eq!((b1["mine"].as_str(), b1["theirs"].as_str(), b1["conflict"].as_bool()), (Some("1"), Some("5"), Some(true)));
        assert_eq!(items.iter().find(|x| x["cell"] == "A3").unwrap()["conflict"], false);
    }

    #[test]
    fn merges_recorded_changes_and_finds_conflicts() {
        // The shared start, with changes recorded; then the copy and this workbook go their ways.
        let id = new();
        apply(id, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": [["a", "1"], ["b", "2"], ["c", "3"]] }, { "op": "changes", "on": true }]));
        let start = file(id);
        let copy = call("sheet.open", &json!({ "name": "s.xlsx", "data": start })).unwrap()["id"].as_u64().unwrap();
        call("sheet.apply", &json!({ "id": copy, "label": "t", "author": "Kim", "ops": [{ "op": "set", "sheet": 0, "r": 0, "c": 1, "input": "10" }, { "op": "set", "sheet": 0, "r": 1, "c": 1, "input": "20" }] })).unwrap();
        // Here: B2 changed too (a conflict); B3 changed only here (not the copy's business).
        call("sheet.apply", &json!({ "id": id, "label": "t", "author": "Lee", "ops": [{ "op": "set", "sheet": 0, "r": 1, "c": 1, "input": "99" }, { "op": "set", "sheet": 0, "r": 2, "c": 1, "input": "7" }] })).unwrap();
        let m = call("sheet.mergeCopy", &json!({ "id": id, "name": "c.xlsx", "data": file(copy) })).unwrap();
        assert_eq!(m["from"], "changes");
        let items = m["items"].as_array().unwrap();
        assert_eq!(items.len(), 2, "{items:?}");
        let b1 = items.iter().find(|x| x["cell"] == "B1").unwrap();
        assert_eq!((b1["theirs"].as_str(), b1["base"].as_str(), b1["conflict"].as_bool(), b1["author"].as_str()), (Some("10"), Some("1"), Some(false), Some("Kim")));
        let b2 = items.iter().find(|x| x["cell"] == "B2").unwrap();
        assert_eq!((b2["mine"].as_str(), b2["theirs"].as_str(), b2["conflict"].as_bool()), (Some("99"), Some("20"), Some(true)));
    }
}
