//! Quick Analysis, recommended charts and recommended pivot tables: what a selection holds (kinds of its columns) and
//! what suits it — conditional formats, charts, totals, a table, pivot tables and sparklines, each as the ops that make it.
//! `sheet.previewOps` applies ops to a scratch copy and returns the sheet as it would be, so the page can show a choice
//! before it is made (no undo step, nothing changes).

use crate::addr::{col_name, Rect};
use crate::model::{Chart, Sheet};
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::{json, Value as Json};

type Res<T> = Result<T, String>;

pub const METHODS: &[&str] = &["sheet.recommend", "sheet.previewOps"];

/// What one column of the selection holds.
#[derive(Debug, Clone, PartialEq)]
pub struct Column {
    pub c: u32,
    pub name: String,
    /// number | date | text | mixed | empty
    pub kind: &'static str,
    pub count: usize,
    pub distinct: usize,
    pub min: f64,
    pub max: f64,
    pub sum: f64,
}

/// The selection, read.
#[derive(Debug, Clone)]
pub struct Shape {
    pub range: Rect,
    pub header: bool,
    pub columns: Vec<Column>,
}

impl Shape {
    /// The rows under the header.
    pub fn body(&self) -> Option<Rect> {
        let r1 = self.range.r1 + u32::from(self.header);
        (r1 <= self.range.r2).then(|| Rect::new(r1, self.range.c1, self.range.r2, self.range.c2))
    }
    fn numbers(&self) -> Vec<&Column> {
        self.columns.iter().filter(|c| c.kind == "number").collect()
    }
    fn labels(&self) -> Option<&Column> {
        self.columns.iter().find(|c| matches!(c.kind, "text" | "date"))
    }
}

fn quoted(name: &str) -> String {
    let mut ch = name.chars();
    let simple = ch.next().is_some_and(|c| c.is_alphabetic() || c == '_') && ch.all(|c| c.is_alphanumeric() || c == '_') && crate::addr::parse_cell(name).is_none();
    if simple {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

fn abs(r: Rect) -> String {
    let one = |r: u32, c: u32| format!("${}${}", col_name(c), r + 1);
    format!("{}:{}", one(r.r1, r.c1), one(r.r2, r.c2))
}

/// Reads the selection: a single cell stands for the block of data around it.
pub fn shape(wb: &Workbook, si: usize, range: Rect, ko: bool) -> Shape {
    let sheet = &wb.doc.sheets[si];
    let mut range = if range.r1 == range.r2 && range.c1 == range.c2 { crate::audit::current_region(sheet, range.r1, range.c1) } else { range };
    // Whole rows or columns end where the data ends.
    let (rows, cols) = sheet.extent();
    range.r2 = range.r2.min(rows.saturating_sub(1).max(range.r1));
    range.c2 = range.c2.min(cols.saturating_sub(1).max(range.c1));
    let first: Vec<&Value> = (range.c1..=range.c2).map(|c| sheet.value(range.r1, c)).collect();
    let header = range.r2 > range.r1 && first.iter().all(|v| matches!(v, Value::Str(s) if !s.trim().is_empty()));
    let r0 = range.r1 + u32::from(header);
    let columns = (range.c1..=range.c2)
        .map(|c| {
            let (mut nums, mut dates, mut texts, mut seen) = (0, 0, 0, std::collections::HashSet::new());
            let (mut min, mut max, mut sum) = (f64::INFINITY, f64::NEG_INFINITY, 0.0);
            for r in r0..=range.r2 {
                match sheet.value(r, c) {
                    Value::Num(n) => {
                        if crate::numfmt::is_date_format(wb.styles.num_fmt(sheet.style_of(r, c))) {
                            dates += 1;
                        } else {
                            nums += 1;
                        }
                        min = min.min(*n);
                        max = max.max(*n);
                        sum += n;
                        seen.insert(n.to_bits().to_string());
                    }
                    Value::Str(s) if !s.is_empty() => {
                        texts += 1;
                        seen.insert(s.to_lowercase());
                    }
                    Value::Bool(b) => {
                        texts += 1;
                        seen.insert(b.to_string());
                    }
                    _ => {}
                }
            }
            let count = nums + dates + texts;
            let kind = match (nums, dates, texts) {
                (0, 0, 0) => "empty",
                (_, 0, 0) => "number",
                (0, _, 0) => "date",
                (0, 0, _) => "text",
                _ if texts == 0 => "number",
                _ => "mixed",
            };
            let name = if header { wb.display(si, range.r1, c) } else if ko { format!("{}열", col_name(c)) } else { format!("Column {}", col_name(c)) };
            Column { c, name, kind, count, distinct: seen.len(), min: if count > 0 && min.is_finite() { min } else { 0.0 }, max: if max.is_finite() { max } else { 0.0 }, sum }
        })
        .collect();
    Shape { range, header, columns }
}

// ───────────────────────── conditional formats

const BAD: (&str, &str) = ("#ffc7ce", "#9c0006");

fn formatting(sh: &Shape, si: usize, sheet: &Sheet) -> Vec<Json> {
    let Some(body) = sh.body() else { return Vec::new() };
    let nums = sh.numbers();
    let mut out = Vec::new();
    // The numbers: the body of the number columns (one block when they stand together).
    if let (Some(a), Some(b)) = (nums.first(), nums.last()) {
        let block = Rect::new(body.r1, a.c, body.r2, b.c);
        let r = |rule: Json| json!({ "op": "conditional", "sheet": si, "index": null, "rule": rule });
        let count: usize = nums.iter().map(|c| c.count).sum();
        let avg = nums.iter().map(|c| c.sum).sum::<f64>() / count.max(1) as f64;
        out.push(json!({ "id": "dataBar", "ops": [r(json!({ "range": block, "type": "dataBar", "colors": ["#638ec6"] }))] }));
        out.push(json!({ "id": "colorScale", "ops": [r(json!({ "range": block, "type": "colorScale", "colors": ["#f8696b", "#ffeb84", "#63be7b"] }))] }));
        out.push(json!({ "id": "iconSet", "ops": [r(json!({ "range": block, "type": "iconSet", "iconSet": "3Arrows" }))] }));
        out.push(json!({ "id": "greater", "value": crate::value::round15(avg), "ops": [r(json!({ "range": block, "type": "cellIs", "op": "greater", "values": [crate::value::round15(avg).to_string()], "style": { "fill": BAD.0, "color": BAD.1 } }))] }));
        out.push(json!({ "id": "top10", "ops": [r(json!({ "range": block, "type": "top", "rank": 10, "percent": true, "style": { "fill": "#c6efce", "color": "#006100" } }))] }));
    }
    // Texts: repeated ones, and the ones that stand alone.
    if let Some(t) = sh.columns.iter().find(|c| c.kind == "text") {
        let col = Rect::new(body.r1, t.c, body.r2, t.c);
        let r = |rule: Json| json!({ "op": "conditional", "sheet": si, "index": null, "rule": rule });
        if t.distinct < t.count {
            out.push(json!({ "id": "duplicate", "ops": [r(json!({ "range": col, "type": "duplicate", "style": { "fill": BAD.0, "color": BAD.1 } }))] }));
        }
        out.push(json!({ "id": "unique", "ops": [r(json!({ "range": col, "type": "unique", "style": { "fill": "#ffeb9c", "color": "#9c5700" } }))] }));
    }
    // Taking away the rules over the selection.
    let mine: Vec<usize> = sheet.conditional.iter().enumerate().filter(|(_, x)| x.areas().any(|a| a.intersects(&sh.range))).map(|(i, _)| i).collect();
    if !mine.is_empty() {
        let ops: Vec<Json> = mine.iter().rev().map(|i| json!({ "op": "conditional", "sheet": si, "index": i, "rule": null })).collect();
        out.push(json!({ "id": "clear", "ops": ops }));
    }
    out
}

// ───────────────────────── charts

fn left_of(sheet: &Sheet, c: u32) -> f64 {
    (0..c).map(|i| if sheet.hidden_cols.contains(&i) { 0.0 } else { *sheet.col_widths.get(&i).unwrap_or(&sheet.default_col_width) }).sum()
}
fn top_of(sheet: &Sheet, r: u32) -> f64 {
    (0..r.min(5000)).map(|i| if sheet.hidden_rows.contains(&i) { 0.0 } else { *sheet.row_heights.get(&i).unwrap_or(&sheet.default_row_height) }).sum()
}

/// The charts that suit the data, best first: `[(kind, reason, extra fields)]`.
pub fn chart_kinds(sh: &Shape) -> Vec<(&'static str, &'static str)> {
    let nums = sh.numbers();
    let n = nums.len();
    if n == 0 {
        return Vec::new();
    }
    let rows = sh.body().map_or(0, |b| b.rows()) as usize;
    let labels = sh.labels();
    let dated = labels.is_some_and(|c| c.kind == "date");
    let positive = nums.iter().all(|c| c.min >= 0.0);
    let mut out: Vec<(&str, &str)> = Vec::new();
    if labels.is_none() && n >= 2 {
        out.push(("scatter", "relation"));
    }
    if dated || rows > 12 {
        out.push(("lineMarkers", "trend"));
    }
    out.push(("column", "compare"));
    if n == 1 && positive && (2..=8).contains(&rows) && labels.is_some() {
        out.push(("pie", "share"));
        out.push(("doughnut", "share"));
    }
    out.push(("bar", "compare"));
    if n >= 2 {
        let big = nums.iter().map(|c| c.max.abs()).fold(0.0, f64::max);
        let small = nums.iter().map(|c| c.max.abs()).fold(f64::INFINITY, f64::min);
        if n == 2 && small > 0.0 && big / small >= 10.0 {
            out.push(("combo", "mix"));
        }
        out.push(("columnStacked", "parts"));
        if positive {
            out.push(("areaStacked", "parts"));
        }
    }
    if !dated && rows <= 12 {
        out.push(("line", "trend"));
    }
    if n >= 3 && rows <= 12 {
        out.push(("radar", "compare"));
    }
    if n == 1 && labels.is_none() && rows >= 10 {
        out.insert(0, ("histogram", "distribution"));
    }
    if n == 1 && labels.is_some() && rows >= 5 && rows <= 30 {
        out.push(("pareto", "distribution"));
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|(k, _)| seen.insert(*k));
    out
}

fn charts(wb: &Workbook, si: usize, sh: &Shape) -> Vec<Json> {
    let sheet = &wb.doc.sheets[si];
    // The labels nearest the numbers, and the numbers (other columns would be empty series).
    let nums = sh.numbers();
    let (first, last) = (nums.first().map_or(sh.range.c1, |c| c.c), nums.last().map_or(sh.range.c2, |c| c.c));
    let label = sh.columns.iter().filter(|c| c.c < first && matches!(c.kind, "text" | "date")).map(|c| c.c).next_back();
    let contiguous = nums.len() as u32 == last - first + 1;
    let data = if contiguous { Rect::new(sh.range.r1, label.unwrap_or(first), sh.range.r2, last).a1() } else { sh.range.a1() };
    let (x, y) = (left_of(sheet, sh.range.c2 + 2).max(0.0), top_of(sheet, sh.range.r1).max(0.0));
    let title = sh.numbers().first().filter(|_| sh.numbers().len() == 1 && sh.header).map(|c| c.name.clone()).unwrap_or_default();
    chart_kinds(sh)
        .into_iter()
        .take(10)
        .enumerate()
        .map(|(i, (kind, why))| {
            let mut ch = json!({ "id": "", "type": kind, "title": title, "data": data, "seriesInRows": false, "headers": sh.header, "x": x, "y": y, "w": 480, "h": 288, "legend": if kind == "pie" || kind == "doughnut" || sh.numbers().len() > 1 { "right" } else { "none" } });
            if kind == "combo" {
                ch["seriesOptions"] = json!([{ "type": "column" }, { "type": "line", "secondary": true, "marker": true }]);
            }
            let chart: Chart = serde_json::from_value(ch.clone()).unwrap_or_default();
            let drawn = crate::json::chart_json(&wb.doc.sheets, sheet, &wb.styles, &chart);
            json!({ "id": format!("c{i}"), "kind": kind, "reason": why, "chart": ch, "drawn": drawn })
        })
        .collect()
}

// ───────────────────────── totals

fn totals(sh: &Shape, si: usize, sheet: &Sheet) -> Vec<Json> {
    let Some(body) = sh.body() else { return Vec::new() };
    let nums = sh.numbers();
    if nums.is_empty() {
        return Vec::new();
    }
    let (a, b) = (nums[0].c, nums[nums.len() - 1].c);
    let all = abs(Rect::new(body.r1, a, body.r2, b));
    let label_col = sh.columns.iter().find(|c| c.kind != "number").map(|c| c.c).filter(|&c| c < a);
    let busy = |cells: &[(u32, u32)]| cells.iter().any(|&(r, c)| sheet.get(r, c).is_some_and(|x| x.has_content()));
    let mut out = Vec::new();
    // Below: one row under the data.
    let below = body.r2 + 1;
    for (id, label) in [("sum", "SUM"), ("average", "AVERAGE"), ("count", "COUNT"), ("percent", ""), ("running", "")] {
        let mut ops = Vec::new();
        let mut at = Vec::new();
        for col in &nums {
            let rng = Rect::new(body.r1, col.c, body.r2, col.c).a1();
            let f = match id {
                "percent" => format!("=SUM({rng})/SUM({all})"),
                "running" => format!("=SUM(${}${}:{}{})", col_name(a), body.r1 + 1, col_name(col.c), body.r2 + 1),
                _ => format!("={label}({rng})"),
            };
            ops.push(json!({ "op": "set", "sheet": si, "r": below, "c": col.c, "input": f }));
            at.push((below, col.c));
        }
        if let Some(lc) = label_col {
            ops.push(json!({ "op": "set", "sheet": si, "r": below, "c": lc, "input": format!("@{id}") }));
            at.push((below, lc));
        }
        let mut style = json!({ "bold": true });
        if id == "percent" {
            style["numFmt"] = json!("0.00%");
        }
        ops.push(json!({ "op": "style", "sheet": si, "ranges": [Rect::new(below, label_col.unwrap_or(a), below, b)], "patch": style }));
        out.push(json!({ "id": format!("{id}Below"), "func": id, "where": "below", "blocked": busy(&at), "cells": at.iter().map(|(r, c)| json!({ "r": r, "c": c })).collect::<Vec<_>>(), "ops": ops }));
    }
    // Right: one column beside the data, a value per row.
    let right = sh.range.c2 + 1;
    for (id, label) in [("sum", "SUM"), ("average", "AVERAGE"), ("count", "COUNT"), ("percent", ""), ("running", "")] {
        let mut ops = Vec::new();
        let mut at = Vec::new();
        for r in body.r1..=body.r2 {
            let rng = Rect::new(r, a, r, b).a1();
            let f = match id {
                "percent" => format!("=SUM({rng})/SUM({all})"),
                "running" => format!("=SUM(${}${}:${}{})", col_name(a), body.r1 + 1, col_name(b), r + 1),
                _ => format!("={label}({rng})"),
            };
            ops.push(json!({ "op": "set", "sheet": si, "r": r, "c": right, "input": f }));
            at.push((r, right));
        }
        if sh.header {
            ops.push(json!({ "op": "set", "sheet": si, "r": sh.range.r1, "c": right, "input": format!("@{id}") }));
            at.push((sh.range.r1, right));
            ops.push(json!({ "op": "style", "sheet": si, "ranges": [Rect::cell(sh.range.r1, right)], "patch": { "bold": true } }));
        }
        if id == "percent" {
            ops.push(json!({ "op": "style", "sheet": si, "ranges": [Rect::new(body.r1, right, body.r2, right)], "patch": { "numFmt": "0.00%" } }));
        }
        out.push(json!({ "id": format!("{id}Right"), "func": id, "where": "right", "blocked": busy(&at), "cells": at.iter().map(|(r, c)| json!({ "r": r, "c": c })).collect::<Vec<_>>(), "ops": ops }));
    }
    out
}

/// The heading words of totals ("@sum" in the ops above) in the workbook's language.
fn total_word(id: &str, ko: bool) -> &'static str {
    match (id, ko) {
        ("sum", false) => "Total",
        ("sum", true) => "합계",
        ("average", false) => "Average",
        ("average", true) => "평균",
        ("count", false) => "Count",
        ("count", true) => "개수",
        ("percent", false) => "% Total",
        ("percent", true) => "합계 비율",
        ("running", false) => "Running total",
        _ => "누계",
    }
}

fn words(ops: &mut [Json], ko: bool) {
    for op in ops {
        if let Some(s) = op.get("input").and_then(Json::as_str).and_then(|s| s.strip_prefix('@')).map(String::from) {
            op["input"] = json!(total_word(&s, ko));
        }
    }
}

// ───────────────────────── pivot tables

/// The pivot tables that suit the data: `(rows, cols, value field, function)`.
pub fn pivot_plans(sh: &Shape) -> Vec<(String, Option<String>, String, &'static str)> {
    if !sh.header {
        return Vec::new();
    }
    // Fields whose items repeat make good rows.
    let groups: Vec<&Column> = sh.columns.iter().filter(|c| matches!(c.kind, "text" | "date") && c.distinct < c.count && c.distinct >= 1).collect();
    let nums = sh.numbers();
    let mut out = Vec::new();
    for g in &groups {
        for n in nums.iter().take(3) {
            out.push((g.name.clone(), None, n.name.clone(), "sum"));
        }
    }
    if let (Some(g1), Some(g2), Some(n)) = (groups.first(), groups.get(1), nums.first()) {
        out.push((g1.name.clone(), Some(g2.name.clone()), n.name.clone(), "sum"));
    }
    for g in &groups {
        if let Some(n) = nums.first() {
            out.push((g.name.clone(), None, n.name.clone(), "average"));
        }
        out.push((g.name.clone(), None, g.name.clone(), "count"));
    }
    out.truncate(8);
    out
}

fn pivots(wb: &Workbook, si: usize, sh: &Shape) -> Vec<Json> {
    let source = format!("{}!{}", quoted(&wb.doc.sheets[si].name), abs(sh.range));
    pivot_plans(sh)
        .into_iter()
        .enumerate()
        .filter_map(|(i, (rows, cols, value, func))| {
            let p = json!({ "id": "", "name": "", "source": source, "r": 2, "c": 0, "rows": [rows], "cols": cols.iter().collect::<Vec<_>>(),
                "values": [{ "field": value, "func": func, "name": "" }], "filters": [], "rowTotals": true, "colTotals": true, "subtotals": true, "form": "compact" });
            let preview = pivot_preview(wb, &p)?;
            Some(json!({ "id": format!("p{i}"), "rows": rows, "cols": cols, "field": value, "func": func, "pivot": p, "preview": preview }))
        })
        .collect()
}

/// The first lines of a pivot table as it would come out (None: it cannot be made).
fn pivot_preview(wb: &Workbook, p: &Json) -> Option<Vec<Vec<String>>> {
    let mut t = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
    t.now_ms = wb.now_ms;
    let at = t.doc.sheets.len();
    crate::ops::apply(&mut t, &[json!({ "op": "addSheet", "at": at }), json!({ "op": "pivot", "sheet": at, "id": "", "pivot": p })]).ok()?;
    let (rows, cols) = t.doc.sheets[at].extent();
    Some((0..rows.min(14)).map(|r| (0..cols.min(6)).map(|c| t.display(at, r, c)).collect()).collect())
}

// ───────────────────────── tables and sparklines

fn tables(sh: &Shape, si: usize, sheet: &Sheet) -> Vec<Json> {
    let mut out = Vec::new();
    let free = !sheet.tables.iter().any(|t| t.range.intersects(&sh.range)) && !sheet.pivots.iter().any(|p| p.range.is_some_and(|x| x.intersects(&sh.range)));
    if free && sh.range.r2 > sh.range.r1 {
        out.push(json!({ "id": "table", "ops": [{ "op": "tableCreate", "sheet": si, "range": sh.range, "headers": sh.header, "style": "TableStyleMedium2" }] }));
    }
    out
}

fn sparklines(sh: &Shape, si: usize) -> Vec<Json> {
    let Some(body) = sh.body() else { return Vec::new() };
    let nums = sh.numbers();
    if nums.len() < 2 {
        return Vec::new();
    }
    let (a, b) = (nums[0].c, nums[nums.len() - 1].c);
    let at = sh.range.c2 + 1;
    let items: Vec<Json> = (body.r1..=body.r2).map(|r| json!({ "r": r, "c": at, "data": Rect::new(r, a, r, b).a1() })).collect();
    [("line", "#376092"), ("column", "#4472c4"), ("winLoss", "#4472c4")]
        .iter()
        .map(|(kind, color)| {
            let mut g = json!({ "type": kind, "color": color, "negColor": "#d00000", "items": items });
            if *kind == "line" {
                g["markers"] = json!(false);
                g["high"] = json!(true);
                g["low"] = json!(true);
            }
            if *kind != "line" {
                g["negative"] = json!(true);
            }
            json!({ "id": kind, "cells": items.iter().map(|x| json!({ "r": x["r"], "c": x["c"] })).collect::<Vec<_>>(), "ops": [{ "op": "sparkline", "sheet": si, "index": null, "group": g }] })
        })
        .collect()
}

// ───────────────────────── the methods

fn sheet_of(wb: &Workbook, args: &Json) -> Res<usize> {
    let s = args.get("sheet").and_then(Json::as_u64).map(|v| v as usize).unwrap_or(wb.doc.active);
    (s < wb.doc.sheets.len()).then_some(s).ok_or_else(|| format!("no sheet {s}"))
}

pub fn recommend(wb: &Workbook, si: usize, range: Rect) -> Json {
    let ko = wb.lang.starts_with("ko");
    let sh = shape(wb, si, range, ko);
    let sheet = &wb.doc.sheets[si];
    let mut tot = totals(&sh, si, sheet);
    for t in &mut tot {
        if let Some(Json::Array(ops)) = t.get_mut("ops") {
            words(ops, ko);
        }
    }
    json!({
        "range": sh.range,
        "ref": sh.range.a1(),
        "header": sh.header,
        "columns": sh.columns.iter().map(|c| json!({ "c": c.c, "name": c.name, "kind": c.kind, "count": c.count, "distinct": c.distinct })).collect::<Vec<_>>(),
        "formatting": formatting(&sh, si, sheet),
        "charts": charts(wb, si, &sh),
        "totals": tot,
        "tables": tables(&sh, si, sheet),
        "pivots": pivots(wb, si, &sh),
        "sparklines": sparklines(&sh, si),
    })
}

/// The sheet after the ops, on a scratch copy (nothing changes).
pub fn preview(wb: &Workbook, si: usize, ops: &[Json]) -> Res<Json> {
    let mut t = Workbook::from_doc(wb.doc.clone(), wb.styles.clone(), &wb.lang);
    t.now_ms = wb.now_ms;
    t.tz_minutes = wb.tz_minutes;
    crate::ops::apply(&mut t, ops)?;
    Ok(json!({
        "sheet": crate::json::sheet_json(&t, &t.doc, si),
        "styles": t.styles.list.iter().map(|s| s.to_json()).collect::<Vec<_>>(),
    }))
}

pub fn call_book(method: &str, wb: &mut Workbook, args: &Json) -> Res<Json> {
    let si = sheet_of(wb, args)?;
    match method {
        "sheet.recommend" => {
            let range = args.get("range").and_then(crate::addr::rect_from_json).unwrap_or_else(|| Rect::cell(0, 0));
            Ok(recommend(wb, si, range))
        }
        "sheet.previewOps" => {
            let ops = args.get("ops").and_then(Json::as_array).cloned().unwrap_or_default();
            preview(wb, si, &ops)
        }
        other => Err(format!("unknown method: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use crate::api::call;
    use serde_json::{json, Value as Json};

    fn book(rows: Json) -> u64 {
        let b = call("sheet.new", &json!({ "lang": "en" })).unwrap();
        let id = b["id"].as_u64().unwrap();
        call("sheet.apply", &json!({ "id": id, "label": "t", "ops": [{ "op": "setMany", "sheet": 0, "r": 0, "c": 0, "rows": rows }] })).unwrap();
        id
    }
    fn sales() -> u64 {
        book(json!([["Region", "Item", "Qty", "Price"], ["East", "Pen", "3", "1.5"], ["West", "Pen", "5", "0.5"], ["East", "Ink", "2", "40"], ["West", "Ink", "7", "35"], ["East", "Pen", "1", "1.5"]]))
    }
    fn rec(id: u64, r: u32, c: u32) -> Json {
        call("sheet.recommend", &json!({ "id": id, "sheet": 0, "range": { "r1": r, "c1": c, "r2": r, "c2": c } })).unwrap()
    }
    fn ids(v: &Json, k: &str) -> Vec<String> {
        v[k].as_array().unwrap().iter().map(|x| x["id"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn reads_the_columns_of_the_block_around_a_cell() {
        let id = sales();
        let v = rec(id, 2, 2);
        assert_eq!(v["ref"], "A1:D6");
        assert_eq!(v["header"], true);
        let kinds: Vec<&str> = v["columns"].as_array().unwrap().iter().map(|c| c["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["text", "text", "number", "number"]);
        assert_eq!(v["columns"][0]["distinct"], 2);
    }

    #[test]
    fn formats_charts_and_totals_are_ops_that_work() {
        let id = sales();
        let v = rec(id, 0, 0);
        assert_eq!(ids(&v, "formatting"), ["dataBar", "colorScale", "iconSet", "greater", "top10", "duplicate", "unique"]);
        let charts = v["charts"].as_array().unwrap();
        assert!(charts.iter().any(|c| c["kind"] == "column") && !charts.iter().any(|c| c["kind"] == "combo"), "{charts:?}");
        // The labels next to the numbers; the other text column stays out.
        assert_eq!(charts[0]["chart"]["data"], "B1:D6");
        // Every chart comes drawn: its categories and series.
        assert_eq!(charts[0]["drawn"]["series"].as_array().unwrap().len(), 2);
        // A total under the numbers, with its heading.
        let sum = v["totals"].as_array().unwrap().iter().find(|t| t["id"] == "sumBelow").unwrap();
        let d = call("sheet.apply", &json!({ "id": id, "label": "t", "ops": sum["ops"] })).unwrap();
        let cell = |r: u64, c: u64| d["cells"].as_array().unwrap().iter().find(|x| x["r"] == r && x["c"] == c).cloned().unwrap();
        assert_eq!(cell(6, 2)["v"], 18.0);
        assert_eq!(cell(6, 0)["v"], "Total");
        // Each running total by rows adds up to the grand total at the end.
        let v = rec(id, 0, 0);
        let run = v["totals"].as_array().unwrap().iter().find(|t| t["id"] == "runningRight").unwrap();
        let d = call("sheet.apply", &json!({ "id": id, "label": "t", "ops": run["ops"] })).unwrap();
        let last = d["cells"].as_array().unwrap().iter().find(|x| x["r"] == 5 && x["c"] == 4).cloned().unwrap();
        assert_eq!(last["v"], 3.0 + 1.5 + 5.0 + 0.5 + 2.0 + 40.0 + 7.0 + 35.0 + 1.0 + 1.5);
        // Formats go in as rules.
        let f = &v["formatting"][0]["ops"];
        let d = call("sheet.apply", &json!({ "id": id, "label": "t", "ops": f })).unwrap();
        assert_eq!(d["sheets"][0]["conditional"][0]["type"], "dataBar");
        assert!(ids(&rec(id, 0, 0), "formatting").contains(&"clear".to_string()));
    }

    #[test]
    fn pivot_tables_come_with_what_they_show() {
        let id = sales();
        let v = rec(id, 0, 0);
        let p = &v["pivots"][0];
        assert_eq!(p["rows"], "Region");
        assert_eq!(p["field"], "Qty");
        let text = serde_json::to_string(&p["preview"]).unwrap();
        assert!(text.contains("East") && text.contains("West") && text.contains("6") && text.contains("12"), "{text}");
        // Two fields that repeat make a table with columns too.
        assert!(v["pivots"].as_array().unwrap().iter().any(|p| p["cols"] == "Item"));
        let d = call("sheet.apply", &json!({ "id": id, "label": "t", "ops": [{ "op": "addSheet", "at": 1 }, { "op": "pivot", "sheet": 1, "id": "", "pivot": p["pivot"] }] })).unwrap();
        assert_eq!(d["sheets"][1]["pivots"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn kinds_of_charts_follow_the_data() {
        // One series of a few shares: a pie. Two numbers without labels: a scatter. Many numbers alone: a histogram.
        let id = book(json!([["Fruit", "Sold"], ["Apple", "4"], ["Pear", "3"], ["Fig", "2"]]));
        let kinds: Vec<String> = rec(id, 0, 0)["charts"].as_array().unwrap().iter().map(|c| c["kind"].as_str().unwrap().into()).collect();
        assert!(kinds.contains(&"pie".into()), "{kinds:?}");
        let id = book(json!([["Month", "Sales", "Rate"], ["Jan", "1200", "3"], ["Feb", "1500", "4"], ["Mar", "1700", "2"]]));
        let kinds: Vec<String> = rec(id, 0, 0)["charts"].as_array().unwrap().iter().map(|c| c["kind"].as_str().unwrap().into()).collect();
        assert!(kinds.contains(&"combo".into()), "{kinds:?}");
        let id = book(json!([["x", "y"], ["1", "2"], ["2", "4"], ["3", "7"]]));
        assert_eq!(rec(id, 0, 0)["charts"][0]["kind"], "scatter");
        let rows: Vec<Json> = (0..15).map(|i| json!([format!("{}", (i * 7) % 11)])).collect();
        let id = book(Json::Array(rows));
        assert_eq!(rec(id, 0, 0)["charts"][0]["kind"], "histogram");
    }

    #[test]
    fn sparklines_tables_and_the_preview_change_nothing() {
        let id = sales();
        let v = rec(id, 0, 0);
        assert_eq!(ids(&v, "sparklines"), ["line", "column", "winLoss"]);
        assert_eq!(ids(&v, "tables"), ["table"]);
        let ops = &v["sparklines"][0]["ops"];
        let p = call("sheet.previewOps", &json!({ "id": id, "sheet": 0, "ops": ops })).unwrap();
        assert_eq!(p["sheet"]["sparklines"].as_array().unwrap().len(), 1);
        assert_eq!(p["sheet"]["sparkValues"][0].as_array().unwrap().len(), 5);
        let snap = call("sheet.snapshot", &json!({ "id": id })).unwrap();
        assert!(snap["sheets"][0]["sparklines"].as_array().unwrap().is_empty());
        assert_eq!(snap["canUndo"], true, "only the typing");
        let t = call("sheet.previewOps", &json!({ "id": id, "sheet": 0, "ops": v["tables"][0]["ops"] })).unwrap();
        assert_eq!(t["sheet"]["tables"].as_array().unwrap().len(), 1);
        assert!(call("sheet.snapshot", &json!({ "id": id })).unwrap()["sheets"][0]["tables"].as_array().unwrap().is_empty());
    }
}
