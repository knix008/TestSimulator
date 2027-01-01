//! Extended charts: what the core computes for the newer chart kinds and options, and pivot charts.
//!
//! A chart keeps its options as extra JSON keys (they round-trip through the workbook JSON as they are):
//! `seriesOptions`, `dataLabels`, `axes`, `binning`, `box`, `totals`, `view3d`, `fill`, `plotFill`, `levels` and `pivot`.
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
use std::sync::Arc;

/// The chart kinds beyond the basic twelve.
pub const EXTRA_KINDS: &[&str] = &[
    "columnPercent", "barPercent", "lineStacked", "linePercent", "areaPercent", "combo", "stockHLC", "stockOHLC", "histogram", "pareto",
    "boxWhisker", "waterfall", "funnel", "treemap", "sunburst", "bubble", "radarFilled", "heatmap", "pieExploded",
    "surface", "surfaceWire", "contour", "contourWire",
    "filledMap", "pieOfPie", "barOfPie", "stockVHLC", "stockVOHLC", "column3D", "bar3D", "line3D", "area3D", "pie3D",
];

/// The kinds a spreadsheet program keeps in the newer chart part (not the classic chart part).
pub const CHARTEX_KINDS: &[&str] = &["histogram", "pareto", "boxWhisker", "waterfall", "funnel", "treemap", "sunburst", "filledMap"];

/// Methods that need no workbook: chart templates.
pub const FREE_METHODS: &[&str] = &["sheet.chartTemplate", "sheet.readChartTemplate"];

/// `sheet.chartTemplate` { look, title, categories, series: [{ name, values }] } → the .crtx file (base64);
/// `sheet.readChartTemplate` { data } → { look }.
pub fn call_free(method: &str, args: &Json) -> Result<Json, String> {
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD;
    match method {
        "sheet.chartTemplate" => {
            let cats: Vec<String> = args.get("categories").and_then(Json::as_array).map(|a| a.iter().map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string)).collect()).unwrap_or_default();
            let series: Vec<(String, Vec<Option<f64>>)> = args
                .get("series")
                .and_then(Json::as_array)
                .map(|a| a.iter().map(|s| (s.get("name").and_then(Json::as_str).unwrap_or("").to_string(), s.get("values").and_then(Json::as_array).map(|v| v.iter().map(Json::as_f64).collect()).unwrap_or_default())).collect())
                .unwrap_or_default();
            let bytes = crate::io::xlsx::write_chart_template(args.get("look").unwrap_or(&Json::Null), args.get("title").and_then(Json::as_str).unwrap_or(""), &cats, &series)?;
            Ok(Json::String(b64.encode(bytes)))
        }
        "sheet.readChartTemplate" => {
            let data = b64.decode(args.get("data").and_then(Json::as_str).unwrap_or("").trim()).map_err(|e| format!("not base64: {e}"))?;
            Ok(json!({ "look": crate::io::xlsx::read_chart_template(&data)? }))
        }
        _ => Err(format!("unknown method: {method}")),
    }
}

/// How a surface chart is seen.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct SurfaceView {
    /// From straight above: bands or lines of equal height.
    pub above: bool,
    /// Lines only.
    pub wire: bool,
    pub rot_x: i32,
    pub rot_y: i32,
}

/// The tilt and the turn a surface has until it is turned (src/office/surface.js has the same).
const SURFACE_VIEW: (i32, i32) = (20, 30);

/// The view of a surface chart; `None` for every other kind.
pub(crate) fn surface_view(chart: &Chart) -> Option<SurfaceView> {
    let (above, wire) = match chart.kind.as_str() {
        "surface" => (false, false),
        "surfaceWire" => (false, true),
        "contour" | "heatmap" => (true, false),
        "contourWire" => (true, true),
        _ => return None,
    };
    if above {
        return Some(SurfaceView { above, wire, rot_x: 90, rot_y: 0 });
    }
    let turn = |k: &str, d: i32| chart.extra.get("view3d").and_then(|v| v.get(k)).and_then(Json::as_f64).map_or(d, |v| v.round() as i32);
    Some(SurfaceView { above, wire, rot_x: turn("rotX", SURFACE_VIEW.0).clamp(0, 90), rot_y: turn("rotY", SURFACE_VIEW.1).rem_euclid(360) })
}

/// The kind and the `view3d` of a surface a file describes.
pub(crate) fn surface_kind(above: bool, wire: bool, rot_x: i32, rot_y: i32) -> (&'static str, Option<Json>) {
    let kind = match (above || rot_x >= 90, wire) {
        (false, false) => "surface",
        (false, true) => "surfaceWire",
        (true, false) => "contour",
        (true, true) => "contourWire",
    };
    let turned = !kind.starts_with("contour") && (rot_x, rot_y) != SURFACE_VIEW;
    (kind, turned.then(|| json!({ "rotX": rot_x, "rotY": rot_y })))
}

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

/// A reference written as text: the sheet it names, if any, and its cells.
pub(crate) fn split_ref(text: &str) -> Option<(Option<String>, Rect)> {
    let t = text.trim().trim_start_matches('=');
    let (sheet, cells) = match t.rsplit_once('!') {
        Some((s, c)) => {
            let s = s.trim();
            let s = s.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')).map_or(s.to_string(), |s| s.replace("''", "'"));
            (Some(s), c)
        }
        None => (None, t),
    };
    Some((sheet, Rect::parse(cells)?))
}

/// A reference as text, with the sheet when one is given.
pub(crate) fn join_ref(sheet: Option<&str>, r: &Rect) -> String {
    let Some(s) = sheet else { return r.a1() };
    // Plain names go without the quotes, as people write them.
    if s.chars().all(|c| c.is_alphanumeric() || c == '_') && !s.starts_with(|c: char| c.is_ascii_digit()) && crate::addr::parse_cell(s).is_none() {
        format!("{s}!{}", r.a1())
    } else {
        format!("'{}'!{}", s.replace('\'', "''"), r.a1())
    }
}

/// The sheet a reference names (`own` when it names none or that one) and its name when it is another.
pub(crate) fn sheet_at<'a>(book: &'a [Arc<Sheet>], own: &'a Sheet, name: Option<String>) -> Option<(&'a Sheet, Option<String>)> {
    let Some(name) = name else { return Some((own, None)) };
    let low = name.to_lowercase();
    if own.name.to_lowercase() == low {
        return Some((own, None));
    }
    book.iter().find(|s| s.name.to_lowercase() == low).map(|s| (&**s, Some(s.name.clone())))
}

/// The sheet the values of a chart's first series are on.
pub(crate) fn home_of<'a>(book: &'a [Arc<Sheet>], own: &'a Sheet, series: &[Series]) -> &'a Sheet {
    sheet_at(book, own, series.first().and_then(|s| s.homes[2].clone())).map_or(own, |x| x.0)
}

/// Whether a chart draws cells of another sheet.
pub(crate) fn looks_away(ch: &Chart) -> bool {
    let away = |v: Option<&Json>| v.and_then(Json::as_str).is_some_and(|s| s.contains('!'));
    let list = |k: &str| ch.extra.get(k).and_then(Json::as_array).map(|l| l.as_slice()).unwrap_or_default();
    ch.data.contains('!')
        || list("seriesRefs").iter().any(|o| ["nameRef", "cats", "values"].iter().any(|k| away(o.get(k))))
        || list("seriesOptions").iter().filter_map(|o| o.get("errorBars")).any(|e| away(e.get("plus")) || away(e.get("minus")))
}

/// Numbers in a range written as `B2:B9` or `Sheet!B2:B9` or a list `1, 2, 3`.
fn numbers(book: &[Arc<Sheet>], own: &Sheet, spec: &str) -> Vec<Json> {
    let spec = spec.trim();
    if let Some((away, r)) = split_ref(spec) {
        let Some((sheet, _)) = sheet_at(book, own, away) else { return Vec::new() };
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

/// Series set one by one, under `seriesRefs`: `[{ name?, nameRef?, cats?, catsList?, values | valuesList }]`. The
/// references may name another sheet (`Sheet2!B2:B9`); the lists are values written in the chart itself.
/// None: the series come from the chart's data range.
pub(crate) fn own_series(book: &[Arc<Sheet>], own: &Sheet, ch: &Chart, styles: &Styles) -> Option<Vec<Series>> {
    let list = ch.extra.get("seriesRefs")?.as_array().filter(|l| !l.is_empty())?;
    let at = |o: &Json, k: &str| o.get(k).and_then(Json::as_str).and_then(split_ref).and_then(|(s, r)| sheet_at(book, own, s).map(|(sheet, home)| (sheet, home, r)));
    let cells = |r: Rect| (r.r1..=r.r2).flat_map(move |row| (r.c1..=r.c2).map(move |c| (row, c))).take(100_000);
    let mut out = Vec::new();
    for (i, o) in list.iter().enumerate() {
        let given = o.get("valuesList").and_then(Json::as_array);
        let (vals, val_ref, val_home, literal): (Vec<Option<f64>>, Rect, Option<String>, bool) = match (at(o, "values"), given) {
            (Some((sheet, home, r)), _) => (cells(r).map(|(r, c)| if let Value::Num(n) = sheet.value(r, c) { Some(*n) } else { None }).collect(), r, home, false),
            (None, Some(l)) => (l.iter().map(Json::as_f64).collect(), Rect::default(), None, true),
            _ => continue,
        };
        let cat = at(o, "cats");
        let (mut cats, mut cat_nums) = (Vec::new(), None);
        if let Some((sheet, _, r)) = &cat {
            cats = cells(*r).map(|(r, c)| cell_text(sheet, styles, r, c)).collect();
            cat_nums = Some(cells(*r).map(|(r, c)| sheet.value(r, c).as_num()).collect());
        } else if let Some(l) = o.get("catsList").and_then(Json::as_array) {
            cats = l.iter().map(|v| v.as_str().map_or_else(|| if v.is_null() { String::new() } else { v.to_string() }, String::from)).collect();
            if l.iter().all(Json::is_number) {
                cat_nums = Some(l.iter().map(Json::as_f64).collect());
            }
        }
        for n in cats.len()..vals.len() {
            cats.push(if cat.is_some() { String::new() } else { (n + 1).to_string() });
        }
        let named = at(o, "nameRef");
        let name = match (&named, o.get("name").and_then(Json::as_str)) {
            (Some((sheet, _, r)), _) => cell_text(sheet, styles, r.r1, r.c1),
            (None, Some(t)) => t.to_string(),
            _ => format!("Series {}", i + 1),
        };
        let (name_ref, name_home) = named.map_or((None, None), |(_, h, r)| (Some(r), h));
        let (cat_ref, cat_home) = cat.map_or((None, None), |(_, h, r)| (Some(r), h));
        out.push(Series { name, name_ref, cat_ref, cats, cat_nums, val_ref, vals, homes: [name_home, cat_home, val_home], literal });
    }
    Some(out)
}

/// A chart's series written out one by one, as `seriesRefs` has them.
pub fn series_refs(book: &[Arc<Sheet>], sheet: &Sheet, ch: &Chart, styles: &Styles) -> Vec<Json> {
    if let Some(l) = ch.extra.get("seriesRefs").and_then(Json::as_array).filter(|l| !l.is_empty()) {
        return l.clone();
    }
    crate::io::xlsx::chart_series(book, sheet, ch, styles)
        .iter()
        .map(|s| {
            let mut o = json!({ "values": join_ref(s.homes[2].as_deref(), &s.val_ref) });
            match &s.name_ref {
                Some(r) => o["nameRef"] = json!(join_ref(s.homes[0].as_deref(), r)),
                None => o["name"] = json!(s.name),
            }
            if let Some(r) = &s.cat_ref {
                o["cats"] = json!(join_ref(s.homes[1].as_deref(), r));
            }
            o
        })
        .collect()
}

/// The names and values of a chart's series as they are drawn.
pub fn series_values(book: &[Arc<Sheet>], sheet: &Sheet, ch: &Chart, styles: &Styles) -> Vec<(String, Vec<String>, Vec<Option<f64>>)> {
    crate::io::xlsx::chart_series(book, sheet, ch, styles).into_iter().map(|s| (s.name, s.cats, s.vals)).collect()
}

/// Keeps `seriesRefs` on their cells when rows, columns or sheets come, go or change their name. `shift`: a reference
/// as text to what it becomes, None when its cells are gone.
pub(crate) fn shift_own_series(ch: &mut Chart, shift: &dyn Fn(&str) -> Option<String>) {
    let Some(list) = ch.extra.get_mut("seriesRefs").and_then(Json::as_array_mut) else { return };
    list.retain_mut(|o| {
        for k in ["nameRef", "cats", "values"] {
            let Some(r) = o.get(k).and_then(Json::as_str).filter(|t| split_ref(t).is_some()) else { continue };
            match shift(r) {
                Some(x) => o[k] = json!(x),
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

/// What a file says about the series of a chart, kept until every sheet is there: `settle` turns it into a data range
/// or, when the series are not side by side in one block, into `seriesRefs`.
pub(crate) const READ_REFS: &str = "readRefs";

pub(crate) fn settle(sheets: &mut [Arc<Sheet>], styles: &Styles) {
    for si in 0..sheets.len() {
        for ci in 0..sheets[si].charts.len() {
            if !sheets[si].charts[ci].extra.contains_key(READ_REFS) {
                continue;
            }
            let mut ch = sheets[si].charts[ci].clone();
            let list = ch.extra.remove(READ_REFS);
            settle_one(sheets, si, &mut ch, list.and_then(|l| l.as_array().cloned()).unwrap_or_default(), styles);
            Arc::make_mut(&mut sheets[si]).charts[ci] = ch;
        }
    }
}

#[cfg(test)]
pub(crate) fn settled(wb: &Workbook, mut ch: Chart) -> Chart {
    let list = ch.extra.remove(READ_REFS).and_then(|l| l.as_array().cloned()).unwrap_or_default();
    settle_one(&wb.doc.sheets, 0, &mut ch, list, &wb.styles);
    ch
}

fn settle_one(sheets: &[Arc<Sheet>], si: usize, ch: &mut Chart, mut list: Vec<Json>, styles: &Styles) {
    let own = &*sheets[si];
    // Error bars name the sheet only when it is another one.
    if let Some(opts) = ch.extra.get_mut("seriesOptions").and_then(Json::as_array_mut) {
        for bars in opts.iter_mut().filter_map(|o| o.get_mut("errorBars")) {
            for k in ["plus", "minus"] {
                if let Some((s, r)) = bars.get(k).and_then(Json::as_str).and_then(split_ref) {
                    bars[k] = json!(join_ref(s.filter(|s| s.to_lowercase() != own.name.to_lowercase()).as_deref(), &r));
                }
            }
        }
    }
    let mut homes: Vec<Option<String>> = Vec::new();
    let mut all: Option<Rect> = None;
    let mut literal = false;
    for o in &mut list {
        let Some(m) = o.as_object_mut() else { continue };
        m.retain(|_, v| !v.is_null());
        for (k, cached) in [("nameRef", "name"), ("cats", "catsList"), ("values", "valuesList")] {
            let text = m.get(k).and_then(Json::as_str).map(String::from);
            match text.as_deref().and_then(split_ref).and_then(|(s, r)| sheet_at(sheets, own, s).map(|(_, h)| (h, r))) {
                Some((home, r)) => {
                    m.insert(k.into(), json!(join_ref(home.as_deref(), &r)));
                    m.remove(cached);
                    if !homes.contains(&home) {
                        homes.push(home);
                    }
                    all = Some(all.map_or(r, |a| Rect::new(a.r1.min(r.r1), a.c1.min(r.c1), a.r2.max(r.r2), a.c2.max(r.c2))));
                }
                // Written out, or cells of another workbook: what the file remembers of them.
                None => {
                    m.remove(k);
                    literal |= k != "nameRef" && m.contains_key(cached);
                }
            }
        }
    }
    list.retain(|o| o.get("values").is_some() || o.get("valuesList").is_some());
    if list.is_empty() {
        return;
    }
    if let ([home], Some(r), false) = (&homes[..], all, literal) {
        let mut plain = ch.clone();
        for (r, headers) in [(r, ch.headers), (split_ref(&ch.data).map_or(r, |x| x.1), ch.headers), (r, !ch.headers)] {
            plain.data = join_ref(home.as_deref(), &r);
            plain.headers = headers;
            let got = crate::io::xlsx::chart_series(sheets, own, &plain, styles);
            let same = |o: &Json, s: &Series| {
                let is = |k: &str, h: &Option<String>, r: Option<&Rect>| o.get(k).and_then(Json::as_str) == r.map(|r| join_ref(h.as_deref(), r)).as_deref();
                // A series without a name takes the one above its cells.
                let unnamed = o.get("nameRef").is_none() && o.get("name").is_none();
                is("values", &s.homes[2], Some(&s.val_ref)) && is("cats", &s.homes[1], s.cat_ref.as_ref()) && (unnamed || is("nameRef", &s.homes[0], s.name_ref.as_ref()))
            };
            if got.len() == list.len() && list.iter().zip(&got).all(|(o, s)| same(o, s)) {
                *ch = plain;
                return;
            }
        }
    }
    ch.data = match (&homes[..], all) {
        ([home], Some(r)) => join_ref(home.as_deref(), &r),
        _ => String::new(),
    };
    ch.extra.insert("seriesRefs".into(), Json::Array(list));
}

/// Adjusts a chart's series for the page and fills `computed` in the chart JSON `m`.
pub(crate) fn decorate(book: &[Arc<Sheet>], sheet: &Sheet, styles: &Styles, ch: &Chart, series: Vec<Series>, m: &mut Map<String, Json>) -> Vec<Series> {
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
        let (levels, rest) = split_levels(home_of(book, sheet, &series), styles, series);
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
            let get = |k: &str| eb.get(k).and_then(|v| v.as_str()).map(|s| numbers(book, sheet, s)).unwrap_or_default();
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
