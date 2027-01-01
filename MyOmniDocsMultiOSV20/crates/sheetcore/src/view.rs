//! How a sheet and a workbook are looked at and worked in: headings, zeros, direction, background picture,
//! named views, ranges that stay open on a protected sheet, automatic outline and workbook statistics.

use crate::addr::{Rect, MAX_COLS};
use crate::formula::Expr;
use crate::model::{Doc, Filter, Password, Sheet};
use crate::ops::Effects;
use crate::workbook::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, BTreeSet};

type Res<T> = Result<T, String>;

fn yes() -> bool {
    true
}
fn is_yes(b: &bool) -> bool {
    *b
}
fn no_password(p: &Password) -> bool {
    !p.is_set()
}
fn is_no(b: &bool) -> bool {
    !*b
}

/// The view settings of a sheet (the usual ones are left out of its JSON).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetView {
    #[serde(default = "yes", skip_serializing_if = "is_yes")]
    pub headings: bool,
    #[serde(default = "yes", skip_serializing_if = "is_yes")]
    pub zeros: bool,
    /// Column A at the right.
    #[serde(default, skip_serializing_if = "is_no")]
    pub rtl: bool,
    /// The sheet has no cells to see: its one chart fills it (a chart sheet).
    #[serde(default, skip_serializing_if = "is_no")]
    pub chart: bool,
    /// A picture tiled behind the cells ("data:image/…").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    /// Ranges that may be edited while the sheet is protected.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub open_ranges: Vec<OpenRange>,
    /// Pictures of headers and footers (hfpics.rs).
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub header_pics: crate::hfpics::HeaderPics,
    /// The headers with all their codes, for a file whose format has no looks in them (only while saving).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_text: Option<Box<crate::pagesetup::HeaderFooter>>,
}

impl Default for SheetView {
    fn default() -> SheetView {
        SheetView { headings: true, zeros: true, rtl: false, chart: false, background: None, open_ranges: Vec::new(), header_pics: Default::default(), header_text: None }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRange {
    pub name: String,
    pub ranges: Vec<Rect>,
    #[serde(default, skip_serializing_if = "no_password")]
    pub password: Password,
    /// Its password was given since the workbook was opened (never kept in a file).
    #[serde(default, skip_serializing_if = "is_no")]
    pub open: bool,
}

/// What a chart sheet refuses: everything about cells, and further objects.
const NOT_ON_CHART_SHEET: &[&str] = &[
    "set", "cellImage", "setMany", "clear", "style", "border", "insertRows", "deleteRows", "insertCols", "deleteCols", "insertCells", "deleteCells", "colWidth", "rowHeight", "autoFit",
    "hide", "merge", "unmerge", "freeze", "sort", "filter", "filterColumn", "fill", "copy", "image", "shapes", "comment", "link", "conditional", "validation", "removeDuplicates",
    "textToColumns", "group", "ungroup", "subtotal", "sparkline", "pivot", "scenario", "dataTable", "printArea", "printTitles", "pageBreak", "showFormulas", "sheetSize", "autoOutline",
    "openRange", "values", "tableCreate", "slicer", "thread", "control", "camera",
];

/// Refuses what a chart sheet has no place for.
pub fn guard_chart_sheet(wb: &Workbook, si: usize, kind: &str, op: &Json) -> Res<()> {
    let on = |i: usize| wb.doc.sheets.get(i).is_some_and(|s| s.misc.view.chart);
    let to = op.get("toSheet").and_then(Json::as_u64).map(|i| i as usize);
    let second = kind == "chart" && op.get("chart").is_some_and(|c| !c.is_null()) && on(si) && wb.doc.sheets[si].charts.iter().any(|c| Some(c.id.as_str()) != op.get("id").and_then(Json::as_str));
    if second || (NOT_ON_CHART_SHEET.contains(&kind) && on(si)) || (kind == "copy" && to.is_some_and(on)) {
        return Err("protected:chartSheet".into());
    }
    Ok(())
}

impl SheetView {
    pub fn is_default(&self) -> bool {
        *self == SheetView::default()
    }
    /// Whether (r, c) may be edited although the sheet is protected and the cell is locked.
    pub fn lets(&self, r: u32, c: u32) -> bool {
        self.open_ranges.iter().any(|x| (x.open || !x.password.is_set()) && x.ranges.iter().any(|q| q.contains(r, c)))
    }
    /// The view as a file keeps it: every range with a password is closed.
    pub fn closed(mut self) -> SheetView {
        self.open_ranges.iter_mut().for_each(|x| x.open = false);
        self
    }
}

/// A named view of the workbook: what each sheet showed.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedView {
    pub name: String,
    #[serde(default)]
    pub active: String,
    #[serde(default)]
    pub sheets: BTreeMap<String, SheetLook>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetLook {
    #[serde(default)]
    pub zoom: f64,
    #[serde(default)]
    pub gridlines: bool,
    #[serde(default)]
    pub headings: bool,
    #[serde(default)]
    pub zeros: bool,
    #[serde(default)]
    pub show_formulas: bool,
    #[serde(default)]
    pub freeze: (u32, u32),
    #[serde(default)]
    pub hidden: bool,
    /// Hidden rows, columns and the filter (when they were to be kept).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rows: Option<BTreeSet<u32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cols: Option<BTreeSet<u32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<Filter>,
    /// Page setup and print area (when they were to be kept).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<crate::pagesetup::PageSetup>,
}

fn look_of(s: &Sheet, rows: bool, page: bool) -> SheetLook {
    SheetLook {
        zoom: s.zoom,
        gridlines: s.gridlines,
        headings: s.misc.view.headings,
        zeros: s.misc.view.zeros,
        show_formulas: s.show_formulas,
        freeze: s.freeze,
        hidden: s.hidden,
        rows: rows.then(|| s.hidden_rows.clone()),
        cols: rows.then(|| s.hidden_cols.clone()),
        filter: if rows { s.filter.clone() } else { None },
        page: page.then(|| s.page.clone()),
    }
}

fn show(s: &mut Sheet, l: &SheetLook) {
    s.zoom = if l.zoom > 0.0 { l.zoom } else { 1.0 };
    s.gridlines = l.gridlines;
    s.misc.view.headings = l.headings;
    s.misc.view.zeros = l.zeros;
    s.show_formulas = l.show_formulas;
    s.freeze = l.freeze;
    s.hidden = l.hidden;
    if let (Some(r), Some(c)) = (&l.rows, &l.cols) {
        s.hidden_rows = r.clone();
        s.hidden_cols = c.clone();
        s.filter = l.filter.clone();
    }
    if let Some(p) = &l.page {
        s.page = p.clone();
    }
}

pub fn handles(kind: &str) -> bool {
    matches!(kind, "view" | "namedView" | "openRange" | "unlockRange" | "autoOutline" | "sheetSize" | "refStyle")
}

/// The ops that only change how things are looked at: no undo step.
pub fn only_looks(kind: &str) -> bool {
    matches!(kind, "view" | "unlockRange" | "refStyle")
}

fn text<'a>(op: &'a Json, k: &str) -> Option<&'a str> {
    op.get(k).and_then(Json::as_str)
}

pub fn apply_op(wb: &mut Workbook, si: usize, kind: &str, op: &Json, fx: &mut Effects) -> Res<()> {
    let flag = |k: &str| op.get(k).and_then(Json::as_bool);
    match kind {
        // { headings?, zeros?, rtl?, background?, headerPics? } — the given ones change; `background` null takes the picture away.
        "view" => {
            let v = &mut wb.doc.sheet_mut(si).misc.view;
            v.headings = flag("headings").unwrap_or(v.headings);
            v.zeros = flag("zeros").unwrap_or(v.zeros);
            v.rtl = flag("rtl").unwrap_or(v.rtl);
            if let Some(b) = op.get("background") {
                v.background = b.as_str().filter(|s| crate::util::parse_data_url(s).is_some()).map(String::from);
                fx.undoable = true;
            }
            if let Some(p) = op.get("headerPics") {
                let pics: crate::hfpics::HeaderPics = serde_json::from_value(p.clone()).map_err(|e| format!("invalid: {e}"))?;
                let good = |p: &crate::hfpics::HeaderPic| p.w > 0.0 && p.h > 0.0 && p.w <= 2000.0 && p.h <= 2000.0 && crate::util::parse_data_url(&p.src).is_some();
                v.header_pics = pics.into_iter().filter(|(k, p)| crate::hfpics::is_key(k) && good(p)).collect();
                fx.undoable = true;
            }
        }
        // { r1c1 }: how references are shown and typed in this workbook.
        "refStyle" => crate::misc::book_mut(&mut wb.doc).r1c1 = flag("r1c1").unwrap_or(false),
        // The width of columns and height of rows that have none of their own.
        "sheetSize" => {
            let s = wb.doc.sheet_mut(si);
            let num = |k: &str| op.get(k).and_then(Json::as_f64).filter(|v| *v > 0.0);
            if let Some(w) = num("colWidth") {
                s.default_col_width = w.min(2000.0);
            }
            if let Some(h) = num("rowHeight") {
                s.default_row_height = h.min(550.0);
            }
        }
        // { name, do: save | show | delete, rows?, page? }
        "namedView" => {
            let name = text(op, "name").map(str::trim).filter(|s| !s.is_empty()).ok_or("invalid: the view needs a name")?.to_string();
            let same = |v: &NamedView| v.name.to_lowercase() == name.to_lowercase();
            match text(op, "do").unwrap_or("save") {
                "delete" => crate::misc::book_mut(&mut wb.doc).views.retain(|v| !same(v)),
                "show" => {
                    let v = crate::misc::book(&wb.doc).and_then(|b| b.views.iter().find(|v| same(v)).cloned()).ok_or("invalid: no such view")?;
                    for i in 0..wb.doc.sheets.len() {
                        if let Some(l) = v.sheets.get(&wb.doc.sheets[i].name) {
                            show(wb.doc.sheet_mut(i), l);
                        }
                    }
                    if wb.doc.sheets.iter().all(|s| s.hidden) {
                        wb.doc.sheet_mut(0).hidden = false;
                    }
                    if let Some(i) = wb.doc.sheet_index(&v.active).filter(|&i| !wb.doc.sheets[i].hidden) {
                        wb.doc.active = i;
                    }
                    fx.full = true;
                }
                _ => {
                    let (rows, page) = (flag("rows").unwrap_or(true), flag("page").unwrap_or(true));
                    let v = NamedView {
                        name: name.clone(),
                        active: wb.doc.sheets[wb.doc.active].name.clone(),
                        sheets: wb.doc.sheets.iter().map(|s| (s.name.clone(), look_of(s, rows, page))).collect(),
                    };
                    let list = &mut crate::misc::book_mut(&mut wb.doc).views;
                    match list.iter().position(same) {
                        Some(i) => list[i] = v,
                        None => list.push(v),
                    }
                }
            }
        }
        // { index?, range: { name, ranges, password? } | null }: a range others may edit on the protected sheet.
        "openRange" => {
            if wb.doc.sheets[si].protection.is_some() {
                return Err("protected:sheet".into());
            }
            let list = &mut wb.doc.sheet_mut(si).misc.view.open_ranges;
            let at = op.get("index").and_then(Json::as_u64).map(|v| v as usize);
            match op.get("range") {
                None | Some(Json::Null) => {
                    let i = at.filter(|&i| i < list.len()).ok_or("no such range")?;
                    list.remove(i);
                }
                Some(v) => {
                    let name = text(v, "name").map(str::trim).filter(|s| !s.is_empty()).ok_or("invalid: the range needs a name")?.to_string();
                    let ranges: Vec<Rect> = v.get("ranges").and_then(Json::as_array).into_iter().flatten().filter_map(crate::addr::rect_from_json).collect();
                    if ranges.is_empty() {
                        return Err("invalid: the range is not given".into());
                    }
                    if list.iter().enumerate().any(|(i, x)| Some(i) != at && x.name.to_lowercase() == name.to_lowercase()) {
                        return Err(format!("invalid: a range {name} already exists"));
                    }
                    let password = match text(v, "password") {
                        Some(p) => crate::protect::password_of(p),
                        None => at.and_then(|i| list.get(i)).map(|x| x.password.clone()).unwrap_or_default(),
                    };
                    let one = OpenRange { name, ranges, password, open: false };
                    match at.filter(|&i| i < list.len()) {
                        Some(i) => list[i] = one,
                        None => list.push(one),
                    }
                }
            }
        }
        // { index, password }: opens a range for this session.
        "unlockRange" => {
            let i = op.get("index").and_then(Json::as_u64).unwrap_or(0) as usize;
            let x = wb.doc.sheet_mut(si).misc.view.open_ranges.get_mut(i).ok_or("no such range")?;
            if !crate::protect::verify(&x.password, text(op, "password").unwrap_or("")) {
                return Err("protected:password".into());
            }
            x.open = true;
        }
        "autoOutline" => {
            if !auto_outline(wb.doc.sheet_mut(si)) {
                return Err("invalid: no formula on this sheet sums up the rows or columns beside it".into());
            }
        }
        other => return Err(format!("unknown op: {other}")),
    }
    Ok(())
}

/// The ranges of this sheet a formula reads.
fn own_ranges(e: &Expr, name: &str) -> Vec<Rect> {
    let mut out = Vec::new();
    e.walk(&mut |x| {
        let Expr::Ref(r) = x else { return };
        if r.invalid || r.sheet.as_deref().is_some_and(|s| !s.eq_ignore_ascii_case(name)) {
            return;
        }
        let b = r.b.unwrap_or(r.a);
        if let (Some(r1), Some(c1), Some(r2), Some(c2)) = (r.a.row, r.a.col, b.row, b.col) {
            out.push(Rect::new(r1.min(r2), c1.min(c2), r1.max(r2), c1.max(c2)));
        }
    });
    out
}

/// Groups the rows (and columns) that a formula right beside them sums up, as deep as the sums go.
fn auto_outline(s: &mut Sheet) -> bool {
    let (mut rows, mut cols): (BTreeSet<(u32, u32)>, BTreeSet<(u32, u32)>) = Default::default();
    let (mut below, mut above, mut right, mut left) = (0, 0, 0, 0);
    for (&(r, c), cell) in &s.cells {
        let Some(f) = &cell.formula else { continue };
        for q in own_ranges(f, &s.name) {
            if q.c1 <= c && c <= q.c2 && q.r2 > q.r1 {
                if q.r2 + 1 == r {
                    rows.insert((q.r1, q.r2));
                    below += 1;
                } else if q.r1 == r + 1 {
                    rows.insert((q.r1, q.r2));
                    above += 1;
                }
            }
            if q.r1 <= r && r <= q.r2 && q.c2 > q.c1 {
                if q.c2 + 1 == c {
                    cols.insert((q.c1, q.c2));
                    right += 1;
                } else if q.c1 == c + 1 && c + 1 < MAX_COLS {
                    cols.insert((q.c1, q.c2));
                    left += 1;
                }
            }
        }
    }
    if rows.is_empty() && cols.is_empty() {
        return false;
    }
    let levels = |list: &BTreeSet<(u32, u32)>| {
        let mut m: BTreeMap<u32, u8> = BTreeMap::new();
        for &(a, b) in list {
            for i in a..=b.min(a + 100_000) {
                let x = m.entry(i).or_insert(0);
                *x = (*x + 1).min(7);
            }
        }
        m
    };
    s.row_levels = levels(&rows);
    s.col_levels = levels(&cols);
    s.summary_below = below >= above;
    s.summary_right = right >= left;
    true
}

/// What the workbook and each sheet hold.
pub fn statistics(doc: &Doc) -> Json {
    let one = |s: &Sheet| {
        let (r, c) = s.extent();
        let count = |f: &dyn Fn(&crate::model::Cell) -> bool| s.cells.values().filter(|x| f(x)).count();
        json!({
            "name": s.name,
            "used": if r > 0 && c > 0 { Rect::new(0, 0, r - 1, c - 1).a1() } else { String::new() },
            "cells": count(&|x| !x.value.is_empty() || x.formula.is_some()),
            "formulas": count(&|x| x.formula.is_some()),
            "errors": count(&|x| matches!(x.value, crate::value::Value::Err(_))),
            "tables": s.tables.len(),
            "pivots": s.pivots.len(),
            "charts": s.charts.len(),
            "images": s.images.len(),
            "shapes": s.shapes.len(),
            "comments": count(&|x| x.note.is_some()) + s.misc.threads.len(),
            "links": count(&|x| x.link.is_some()),
            "rules": s.conditional.len(),
            "validations": s.validation.len(),
        })
    };
    json!({ "sheets": doc.sheets.iter().map(|s| one(s)).collect::<Vec<_>>(), "names": doc.names.len(), "styles": crate::misc::book(doc).map_or(0, |b| b.cell_styles.len()) })
}

#[cfg(test)]
mod tests {
    use crate::api::call;
    use serde_json::{json, Value as Json};

    fn book(rows: Json) -> u64 {
        let id = call("sheet.new", &json!({ "lang": "en", "now": 1_797_000_000_000.0, "tz": 0 })).unwrap()["id"].as_u64().unwrap();
        ops(id, json!([{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": rows }])).unwrap();
        id
    }
    fn ops(id: u64, list: Json) -> Result<Json, String> {
        call("sheet.apply", &json!({ "id": id, "ops": list }))
    }
    fn sheet(id: u64) -> Json {
        call("sheet.snapshot", &json!({ "id": id })).unwrap()["sheets"][0].clone()
    }
    fn again(id: u64, format: &str) -> u64 {
        let data = call("sheet.save", &json!({ "id": id, "format": format })).unwrap();
        let data = data.as_str().map(String::from).unwrap_or_else(|| data["data"].as_str().unwrap().to_string());
        call("sheet.open", &json!({ "name": format!("a.{format}"), "data": data, "lang": "en" })).unwrap()["id"].as_u64().unwrap()
    }
    const DOT: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    #[test]
    fn looks_stay_in_the_files() {
        let id = book(json!([["1", "0"]]));
        ops(
            id,
            json!([
                { "op": "view", "sheet": 0, "headings": false, "zeros": false, "rtl": true, "background": DOT },
                { "op": "refStyle", "r1c1": true },
                { "op": "sheetSize", "sheet": 0, "colWidth": 100.0 },
                { "op": "openRange", "sheet": 0, "range": { "name": "Input", "ranges": [{ "r1": 1, "c1": 0, "r2": 3, "c2": 1 }], "password": "k" } },
                { "op": "namedView", "name": "All", "do": "save" },
                { "op": "protectSheet", "sheet": 0, "password": "" }
            ]),
        )
        .unwrap();
        for f in ["xlsx", "ods", "xls"] {
            let b = again(id, f);
            let snap = call("sheet.snapshot", &json!({ "id": b })).unwrap();
            let s = &snap["sheets"][0];
            let v = &s["view"];
            assert_eq!((&v["headings"], &v["zeros"], &v["rtl"]), (&json!(false), &json!(false), &json!(true)), "{f}");
            assert_eq!(v["background"], json!(DOT), "{f}");
            assert_eq!(v["openRanges"][0]["name"], "Input", "{f}");
            assert_eq!(s["bookMisc"]["r1c1"], true, "{f}");
            assert_eq!(s["bookMisc"]["views"][0]["name"], "All", "{f}");
            assert!((s["defaultColWidth"].as_f64().unwrap() - 100.0).abs() < 2.0, "{f}");
            // Closed until its password is given.
            let set = json!([{ "op": "set", "sheet": 0, "r": 1, "c": 0, "input": "5" }]);
            assert_eq!(ops(b, set.clone()).unwrap_err(), "protected:cell", "{f}");
            assert_eq!(ops(b, json!([{ "op": "unlockRange", "sheet": 0, "index": 0, "password": "x" }])).unwrap_err(), "protected:password");
            ops(b, json!([{ "op": "unlockRange", "sheet": 0, "index": 0, "password": "k" }])).unwrap();
            ops(b, set).unwrap();
            assert_eq!(ops(b, json!([{ "op": "set", "sheet": 0, "r": 9, "c": 0, "input": "5" }])).unwrap_err(), "protected:cell");
        }
    }

    #[test]
    fn named_views_bring_back_what_was_seen() {
        let id = book(json!([["a", "b"], ["1", "2"], ["3", "4"]]));
        ops(id, json!([{ "op": "hide", "sheet": 0, "rows": [1], "hidden": true }, { "op": "zoom", "sheet": 0, "zoom": 1.5 }, { "op": "namedView", "name": "Short" }])).unwrap();
        ops(id, json!([{ "op": "hide", "sheet": 0, "rows": [1], "hidden": false }, { "op": "zoom", "sheet": 0, "zoom": 1.0 }, { "op": "freeze", "sheet": 0, "rows": 1, "cols": 0 }])).unwrap();
        ops(id, json!([{ "op": "namedView", "name": "short", "do": "show" }])).unwrap();
        let s = sheet(id);
        assert_eq!((&s["hiddenRows"], &s["zoom"], &s["freeze"]["rows"]), (&json!([1]), &json!(1.5), &json!(0)));
        ops(id, json!([{ "op": "namedView", "name": "SHORT", "do": "delete" }])).unwrap();
        assert!(ops(id, json!([{ "op": "namedView", "name": "Short", "do": "show" }])).is_err());
    }

    #[test]
    fn outline_from_the_sums() {
        let id = book(json!([["1"], ["2"], ["=SUM(A1:A2)"], ["4"], ["5"], ["=SUM(A4:A5)"], ["=SUM(A1:A6)"]]));
        ops(id, json!([{ "op": "autoOutline", "sheet": 0 }])).unwrap();
        let s = sheet(id);
        assert_eq!(s["rowLevels"], json!({ "0": 2, "1": 2, "2": 1, "3": 2, "4": 2, "5": 1 }));
        assert_eq!(s["summaryBelow"], true);
        let id = book(json!([["1", "x"]]));
        assert!(ops(id, json!([{ "op": "autoOutline", "sheet": 0 }])).is_err());
    }

    #[test]
    fn counts_what_is_there() {
        let id = book(json!([["1", "=A1/0"], ["", "=A1"]]));
        let j = call("sheet.statistics", &json!({ "id": id })).unwrap();
        let s = &j["sheets"][0];
        assert_eq!((&s["used"], &s["cells"], &s["formulas"], &s["errors"]), (&json!("A1:B2"), &json!(3), &json!(2), &json!(1)));
    }

    #[test]
    fn text_goes_into_columns_the_chosen_way() {
        let id = book(json!([["'007;;a b"], ["'1-2-2026;\"x;y\";c"]]));
        ops(
            id,
            json!([{ "op": "textToColumns", "sheet": 0, "range": { "r1": 0, "c1": 0, "r2": 1, "c2": 0 }, "delimiters": ";", "qualifier": "\"", "merge": false, "types": ["text", "skip", "general"], "to": { "r": 0, "c": 3 } }]),
        )
        .unwrap();
        let s = sheet(id);
        let at = |r: u64, c: u64| s["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap_or(Json::Null);
        assert_eq!((&at(0, 3)["d"], &at(0, 3)["k"], &at(0, 4)["d"], &at(1, 4)["d"]), (&json!("007"), &json!("s"), &json!("a b"), &json!("c")));
        assert_eq!(at(0, 0)["d"], "007;;a b");
        ops(id, json!([{ "op": "textToColumns", "sheet": 0, "range": { "r1": 0, "c1": 0, "r2": 0, "c2": 0 }, "breaks": [3, 5], "to": { "r": 5, "c": 0 } }])).unwrap();
        let s = sheet(id);
        let at = |r: u64, c: u64| s["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap_or(Json::Null);
        assert_eq!((&at(5, 0)["v"], &at(5, 1)["d"], &at(5, 2)["d"]), (&json!(7), &json!(";;"), &json!("a b")));
    }
}
