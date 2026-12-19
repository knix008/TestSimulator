//! Extended charts: what the core computes for the newer chart kinds and options, and pivot charts.
//!
//! A chart keeps its options as extra JSON keys (they round-trip through the workbook JSON as they are):
//! `seriesOptions`, `dataLabels`, `axes`, `binning`, `box`, `totals`, `fill`, `plotFill`, `levels` and `pivot`.
//! The page draws them (src/office/chartx.js); this module adds what it needs from the cells under the
//! `computed` key of the chart JSON — the category levels of treemaps and sunbursts and the values of custom
//! error bars — and keeps a pivot chart's data range on its pivot table.

use crate::addr::Rect;
use crate::io::xlsx::Series;
use crate::model::{Chart, Sheet, Styles};
use crate::pivot::layout::{Level, LineKind};
use crate::pivot::{self, Kind};
use crate::value::Value;
use crate::workbook::Workbook;
use serde_json::{json, Map, Value as Json};

/// The chart kinds beyond the basic twelve.
pub const EXTRA_KINDS: &[&str] = &[
    "columnPercent", "barPercent", "lineStacked", "linePercent", "areaPercent", "combo", "stockHLC", "stockOHLC", "histogram", "pareto",
    "boxWhisker", "waterfall", "funnel", "treemap", "sunburst", "bubble", "radarFilled", "heatmap", "pieExploded",
];

/// The kinds a spreadsheet program keeps in the newer chart part (not the classic chart part).
pub const CHARTEX_KINDS: &[&str] = &["histogram", "pareto", "boxWhisker", "waterfall", "funnel", "treemap", "sunburst"];

pub fn is_chartex(kind: &str) -> bool {
    CHARTEX_KINDS.contains(&kind)
}

/// Whether a series value list holds no numbers but its cells hold text (a category level, not a series).
fn is_text_column(sheet: &Sheet, s: &Series) -> bool {
    s.vals.iter().all(|v| v.is_none()) && {
        let r = s.val_ref;
        sheet.cells_in(r).any(|(_, _, c)| matches!(c.value, Value::Str(_)))
    }
}

fn cell_text(sheet: &Sheet, styles: &Styles, r: u32, c: u32) -> String {
    match sheet.get(r, c) {
        Some(cell) => crate::numfmt::format(&cell.value, styles.num_fmt(cell.style)).text,
        None => String::new(),
    }
}

/// The text of each point along a series range.
fn texts(sheet: &Sheet, styles: &Styles, r: &Rect) -> Vec<String> {
    let mut out = Vec::new();
    for row in r.r1..=r.r2 {
        for col in r.c1..=r.c2 {
            out.push(cell_text(sheet, styles, row, col));
        }
    }
    out
}

/// The category levels of a hierarchical chart (outermost first) and the series that remain once the leading
/// text columns are taken as levels. Blank cells in a level repeat the item above them.
pub(crate) fn split_levels(sheet: &Sheet, styles: &Styles, mut series: Vec<Series>) -> (Vec<Vec<String>>, Vec<Series>) {
    let Some(first) = series.first() else { return (Vec::new(), series) };
    let mut levels = vec![first.cats.clone()];
    let mut take = 0;
    while take + 1 < series.len() && is_text_column(sheet, &series[take]) {
        levels.push(texts(sheet, styles, &series[take].val_ref));
        take += 1;
    }
    series.drain(..take);
    let n = levels.iter().map(|l| l.len()).max().unwrap_or(0);
    for l in &mut levels {
        l.resize(n, String::new());
        let mut last = String::new();
        for t in l.iter_mut() {
            if t.trim().is_empty() {
                t.clone_from(&last);
            } else {
                last.clone_from(t);
            }
        }
    }
    (levels, series)
}

/// Numbers in a range written as `B2:B9` or `Sheet!B2:B9` (only the sheet's own cells are read) or a list `1, 2, 3`.
fn numbers(sheet: &Sheet, spec: &str) -> Vec<Json> {
    let spec = spec.trim();
    let local = spec.rsplit('!').next().unwrap_or(spec).replace('$', "");
    if let Some(r) = Rect::parse(&local) {
        let mut out = Vec::new();
        for row in r.r1..=r.r2 {
            for col in r.c1..=r.c2 {
                out.push(match sheet.value(row, col) {
                    Value::Num(n) => json!(n),
                    _ => Json::Null,
                });
            }
        }
        return out;
    }
    spec.split([',', ';']).map(|t| t.trim().parse::<f64>().map(|n| json!(n)).unwrap_or(Json::Null)).collect()
}

/// Series set one by one (macros do that), under `seriesRefs`: `[{ name?, nameRef?, cats?, values }]` with the
/// ranges of the chart's own sheet. None: the series come from the chart's data range.
pub(crate) fn own_series(sheet: &Sheet, ch: &Chart, styles: &Styles) -> Option<Vec<Series>> {
    let list = ch.extra.get("seriesRefs")?.as_array().filter(|l| !l.is_empty())?;
    let rect = |o: &Json, k: &str| o.get(k).and_then(Json::as_str).and_then(Rect::parse);
    let cells = |r: Rect| (r.r1..=r.r2).flat_map(move |row| (r.c1..=r.c2).map(move |c| (row, c))).take(100_000);
    let shown = |r: u32, c: u32| sheet.get(r, c).map_or(String::new(), |x| crate::numfmt::format(&x.value, styles.num_fmt(x.style)).text);
    let mut out = Vec::new();
    for (i, o) in list.iter().enumerate() {
        let Some(val_ref) = rect(o, "values") else { continue };
        let vals: Vec<Option<f64>> = cells(val_ref).map(|(r, c)| if let Value::Num(n) = sheet.value(r, c) { Some(*n) } else { None }).collect();
        let cat_ref = rect(o, "cats");
        let mut cats: Vec<String> = cat_ref.map(|r| cells(r).map(|(r, c)| shown(r, c)).collect()).unwrap_or_default();
        for n in cats.len()..vals.len() {
            cats.push(if cat_ref.is_some() { String::new() } else { (n + 1).to_string() });
        }
        let name_ref = rect(o, "nameRef");
        let name = match (name_ref, o.get("name").and_then(Json::as_str)) {
            (Some(r), _) => shown(r.r1, r.c1),
            (None, Some(t)) => t.to_string(),
            _ => format!("Series {}", i + 1),
        };
        let cat_nums = cat_ref.map(|r| cells(r).map(|(r, c)| sheet.value(r, c).as_num()).collect());
        out.push(Series { name, name_ref, cat_ref, cats, cat_nums, val_ref, vals });
    }
    Some(out)
}

/// A chart's series written out one by one, as `seriesRefs` has them.
pub fn series_refs(sheet: &Sheet, ch: &Chart, styles: &Styles) -> Vec<Json> {
    if let Some(l) = ch.extra.get("seriesRefs").and_then(Json::as_array).filter(|l| !l.is_empty()) {
        return l.clone();
    }
    crate::io::xlsx::chart_series(sheet, ch, styles)
        .iter()
        .map(|s| {
            let mut o = json!({ "values": s.val_ref.a1() });
            match s.name_ref {
                Some(r) => o["nameRef"] = json!(r.a1()),
                None => o["name"] = json!(s.name),
            }
            if let Some(r) = s.cat_ref {
                o["cats"] = json!(r.a1());
            }
            o
        })
        .collect()
}

/// The names and values of a chart's series as they are drawn.
pub fn series_values(sheet: &Sheet, ch: &Chart, styles: &Styles) -> Vec<(String, Vec<String>, Vec<Option<f64>>)> {
    crate::io::xlsx::chart_series(sheet, ch, styles).into_iter().map(|s| (s.name, s.cats, s.vals)).collect()
}

/// Keeps `seriesRefs` on their cells when rows or columns come or go.
pub(crate) fn shift_own_series(ch: &mut Chart, shift: &dyn Fn(Rect) -> Option<Rect>) {
    let Some(list) = ch.extra.get_mut("seriesRefs").and_then(Json::as_array_mut) else { return };
    list.retain_mut(|o| {
        for k in ["nameRef", "cats", "values"] {
            let Some(r) = o.get(k).and_then(Json::as_str).and_then(Rect::parse) else { continue };
            match shift(r) {
                Some(x) => o[k] = json!(x.a1()),
                None if k == "values" => return false,
                None => {
                    if let Some(m) = o.as_object_mut() {
                        m.remove(k);
                    }
                }
            }
        }
        true
    });
}

/// Adjusts a chart's series for the page and fills `computed` in the chart JSON `m`.
pub(crate) fn decorate(sheet: &Sheet, styles: &Styles, ch: &Chart, series: Vec<Series>, m: &mut Map<String, Json>) -> Vec<Series> {
    let mut series = series;
    let mut computed = Map::new();
    // Points a pivot chart leaves out (subtotal and blank rows of the table).
    if let Some(skip) = ch.extra.get("pivotSkip").and_then(|v| v.as_array()) {
        let skip: Vec<usize> = skip.iter().filter_map(|v| v.as_u64().map(|n| n as usize)).collect();
        for s in &mut series {
            let keep = |i: &usize| !skip.contains(i);
            s.cats = s.cats.iter().enumerate().filter(|(i, _)| keep(i)).map(|(_, v)| v.clone()).collect();
            s.vals = s.vals.iter().enumerate().filter(|(i, _)| keep(i)).map(|(_, v)| *v).collect();
        }
    }
    if let Some(cats) = ch.extra.get("pivotCats").and_then(|v| v.as_array()) {
        let cats: Vec<String> = cats.iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
        for s in series.iter_mut().filter(|s| s.vals.len() == cats.len()) {
            s.cats = cats.clone();
        }
    }
    if matches!(ch.kind.as_str(), "treemap" | "sunburst") {
        let (levels, rest) = split_levels(sheet, styles, series);
        series = rest;
        computed.insert("levels".into(), json!(levels));
    }
    if let Some(opts) = ch.extra.get("seriesOptions").and_then(|v| v.as_array()) {
        let mut errors = Map::new();
        for (i, o) in opts.iter().enumerate() {
            let Some(eb) = o.get("errorBars") else { continue };
            if eb.get("type").and_then(|t| t.as_str()) != Some("custom") {
                continue;
            }
            let get = |k: &str| eb.get(k).and_then(|v| v.as_str()).map(|s| numbers(sheet, s)).unwrap_or_default();
            errors.insert(i.to_string(), json!({ "plus": get("plus"), "minus": get("minus") }));
        }
        if !errors.is_empty() {
            computed.insert("errors".into(), Json::Object(errors));
        }
    }
    if !computed.is_empty() {
        m.insert("computed".into(), Json::Object(computed));
    }
    series
}

/// Removes what the core computes from a chart the page sends back.
pub fn strip_computed(ch: &mut Chart) {
    for k in ["categories", "series", "computed"] {
        ch.extra.remove(k);
    }
}

// ───────────────────────── pivot charts

/// What a pivot chart shows: its range, the points to leave out, and (when the columns or the labels are not simply
/// side by side) the series and category names one by one.
struct PivotPlot {
    rect: Rect,
    skip: Vec<usize>,
    series: Vec<Json>,
    cats: Vec<String>,
}

/// Totals, blank rows and the rows of outer items stay out of a pivot chart; folded items stay in.
fn pivot_plot(wb: &Workbook, si: usize, pi: usize) -> Option<PivotPlot> {
    let p = wb.doc.sheets[si].pivots.get(pi)?;
    let lay = pivot::layout(&wb.doc, si, p, wb.lang.starts_with("ko")).ok()?;
    let pick = |lines: &[pivot::layout::Line]| -> Vec<u32> {
        let of = |f: &dyn Fn(&pivot::layout::Line) -> bool| -> Vec<u32> { lines.iter().enumerate().filter(|(_, l)| f(l)).map(|(i, _)| i as u32).collect() };
        let v = of(&|l| l.kind == LineKind::Item);
        // Without fields the grand total is all there is.
        if v.is_empty() {
            of(&|l| l.data)
        } else {
            v
        }
    };
    let (rows, cols) = (pick(&lay.row_lines), pick(&lay.col_lines));
    let (first, last) = (*rows.first()?, *rows.last()?);
    let (left, right) = (*cols.first()?, *cols.last()?);
    let has_cols = !p.cols.is_empty();
    let label = lay.first_col - 1;
    // Series names stand in one row above the first point only in a plain table.
    let names = if has_cols { lay.col_levels.len() as u32 } else { 1 };
    let odd = left != 0 || right - left + 1 != cols.len() as u32 || first != 0 || names > 1;
    let top = if odd { lay.first_row - 1 } else { lay.first_row - 1 - u32::from(has_cols) };
    let rect = Rect::new(p.r + top, p.c + label, p.r + lay.first_row + last, p.c + lay.first_col + right);
    let body = top + 1;
    let skip: Vec<usize> = (body..=lay.first_row + last).filter(|r| *r < lay.first_row || !rows.contains(&(*r - lay.first_row))).map(|r| (r - body) as usize).collect();
    let mut series = Vec::new();
    for c in cols.iter().filter(|_| odd) {
        // The labels above the column: the nearest one to the left at every depth.
        let heads: Vec<u32> = if has_cols { (lay.head..lay.head + names).collect() } else { vec![lay.first_row - 1] };
        let above = |r: u32| lay.cells.iter().filter(|x| x.r == r && x.c >= lay.first_col && x.c <= lay.first_col + c).max_by_key(|x| x.c).map(|x| pivot::item_text(&x.v));
        let name: Vec<String> = heads.into_iter().filter_map(above).filter(|t| !t.is_empty()).collect();
        let x = p.c + lay.first_col + c;
        series.push(json!({ "name": name.join(" - "), "cats": Rect::new(p.r + body, p.c + label, rect.r2, p.c + label).a1(), "values": Rect::new(p.r + body, x, rect.r2, x).a1() }));
    }
    // The innermost label alone does not say which row it is when the values stand below each other.
    let mut cats = Vec::new();
    if lay.row_levels.contains(&Level::Values) && lay.row_levels.len() > 1 {
        let mut now: Vec<String> = vec![String::new(); lay.row_levels.len()];
        for (i, _) in lay.row_lines.iter().enumerate() {
            for x in lay.cells.iter().filter(|x| x.r == lay.first_row + i as u32 && x.kind == Kind::Label) {
                now[x.level] = pivot::item_text(&x.v);
                now[x.level + 1..].iter_mut().for_each(String::clear);
            }
            if rows.contains(&(i as u32)) {
                cats.push(now.iter().filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join(" - "));
            }
        }
    }
    Some(PivotPlot { rect, skip, series, cats })
}

/// Points chart `ci` of sheet `si` at its pivot table again (when the chart has one).
pub fn sync_chart(wb: &mut Workbook, si: usize, ci: usize) {
    let Some(pid) = wb.doc.sheets[si].charts.get(ci).and_then(|c| c.extra.get("pivot")).and_then(|v| v.as_str()).map(str::to_string) else { return };
    let Some(pi) = wb.doc.sheets[si].pivots.iter().position(|p| p.id == pid) else { return };
    let Some(plot) = pivot_plot(wb, si, pi) else { return };
    let ch = &mut wb.doc.sheet_mut(si).charts[ci];
    ch.data = plot.rect.a1();
    ch.headers = true;
    ch.series_in_rows = false;
    for (key, value) in [("pivotSkip", json!(plot.skip)), ("seriesRefs", json!(plot.series)), ("pivotCats", json!(plot.cats))] {
        if value.as_array().is_some_and(|a| a.is_empty()) {
            ch.extra.remove(key);
        } else {
            ch.extra.insert(key.into(), value);
        }
    }
}

/// Follows a redrawn pivot table with the charts bound to it.
pub fn sync_pivot(wb: &mut Workbook, si: usize, pi: usize) {
    let Some(pid) = wb.doc.sheets[si].pivots.get(pi).map(|p| p.id.clone()) else { return };
    let bound: Vec<usize> = wb.doc.sheets[si].charts.iter().enumerate().filter(|(_, c)| c.extra.get("pivot").and_then(|v| v.as_str()) == Some(pid.as_str())).map(|(i, _)| i).collect();
    for ci in bound {
        sync_chart(wb, si, ci);
    }
}

#[cfg(test)]
mod tests {
    use crate::model::{Pivot, PivotValue};
    use crate::workbook::Workbook;
    use serde_json::json;

    fn book(rows: &[&[&str]]) -> Workbook {
        let mut wb = Workbook::new("en");
        for (r, row) in rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                wb.set_input(0, r as u32, c as u32, v).unwrap();
            }
        }
        wb.recalc_all();
        wb
    }

    fn chart_of(wb: &Workbook) -> serde_json::Value {
        crate::json::sheet_json(wb, &wb.doc, 0)["charts"][0].clone()
    }

    #[test]
    fn computed_levels_and_errors() {
        let mut wb = book(&[&["Region", "City", "Sales", "Err"], &["East", "A", "5", "1"], &["", "B", "7", "2"], &["West", "C", "3", "0.5"]]);
        let chart = json!({ "id": "t", "type": "treemap", "data": "A1:C4", "x": 0, "y": 0, "w": 300, "h": 200,
            "seriesOptions": [{ "errorBars": { "type": "custom", "plus": "D2:D4", "minus": "1,2,3" } }] });
        crate::ops::apply(&mut wb, &[json!({ "op": "chart", "sheet": 0, "id": "t", "chart": chart })]).unwrap();
        let ch = chart_of(&wb);
        assert_eq!(ch["computed"]["levels"], json!([["East", "East", "West"], ["A", "B", "C"]]));
        assert_eq!(ch["series"].as_array().unwrap().len(), 1);
        assert_eq!(ch["series"][0]["values"], json!([5, 7, 3]));
        assert_eq!(ch["computed"]["errors"]["0"]["plus"], json!([1.0, 2.0, 0.5]));
        assert_eq!(ch["computed"]["errors"]["0"]["minus"], json!([1.0, 2.0, 3.0]));
        // Sending the chart back with what was computed keeps none of it.
        let mut back = ch.clone();
        back["title"] = json!("T");
        crate::ops::apply(&mut wb, &[json!({ "op": "chart", "sheet": 0, "id": "t", "chart": back })]).unwrap();
        let c = &wb.doc.sheets[0].charts[0];
        assert!(!c.extra.contains_key("computed") && !c.extra.contains_key("series"));
        assert!(c.extra.contains_key("seriesOptions"));
        let text = String::from_utf8(crate::json::save(&wb)).unwrap();
        let wb2 = crate::json::load(text.as_bytes(), "en").unwrap();
        assert!(!wb2.doc.sheets[0].charts[0].extra.contains_key("computed"));
        assert_eq!(wb2.doc.sheets[0].charts[0].extra["seriesOptions"], wb.doc.sheets[0].charts[0].extra["seriesOptions"]);
    }

    #[test]
    fn pivot_chart_follows_its_table() {
        let mut wb = book(&[&["Region", "Product", "Sales"], &["East", "Pens", "10"], &["East", "Ink", "7"], &["West", "Pens", "5"], &["West", "Ink", "3"]]);
        let p = Pivot {
            id: "p1".into(),
            source: "Sheet1!A1:C5".into(),
            r: 0,
            c: 5,
            rows: vec!["Region".into()],
            values: vec![PivotValue { field: "Sales".into(), func: "sum".into(), name: String::new(), ..Default::default() }],
            row_totals: true,
            col_totals: true,
            subtotals: true,
            ..Default::default()
        };
        wb.doc.sheet_mut(0).pivots.push(p);
        crate::pivot::draw(&mut wb, 0, 0).unwrap();
        crate::ops::apply(&mut wb, &[json!({ "op": "chart", "sheet": 0, "id": "pc", "chart": { "id": "pc", "type": "column", "pivot": "p1", "w": 300, "h": 200 } })]).unwrap();
        assert_eq!(wb.doc.sheets[0].charts[0].data, "F1:G3");
        let ch = chart_of(&wb);
        assert_eq!(ch["categories"], json!(["East", "West"]));
        assert_eq!(ch["series"][0]["values"], json!([17, 8]));
        // Two row fields with subtotals: the subtotal rows are left out.
        let mut p = wb.doc.sheets[0].pivots[0].clone();
        p.rows = vec!["Region".into(), "Product".into()];
        wb.doc.sheet_mut(0).pivots[0] = p;
        crate::pivot::draw(&mut wb, 0, 0).unwrap();
        let ch = chart_of(&wb);
        assert_eq!(ch["categories"], json!(["Ink", "Pens", "Ink", "Pens"]));
        assert_eq!(ch["series"][0]["values"], json!([7, 10, 3, 5]));
    }
}
