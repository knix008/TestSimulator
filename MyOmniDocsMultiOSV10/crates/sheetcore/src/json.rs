//! The JSON the page sees: `Book`, `Sheet`, `Cell`, `Delta` (API.md), and the lossless
//! "json" file form that reads back into a workbook.

use crate::addr::rect_from_json;
use crate::cf::{self, CfOut};
use crate::model::{Cell, Chart, DefName, Doc, Filter, Image, Note, Props, Rule, Sheet, Style, Styles, Validation};
use crate::numfmt;
use crate::value::num_json;
use crate::workbook::Workbook;
use serde_json::{json, Map, Value as Json};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

pub fn cell_json(styles: &Styles, si: Option<usize>, r: u32, c: u32, cell: Option<&Cell>, cf: Option<&CfOut>) -> Json {
    let mut m = Map::new();
    if let Some(si) = si {
        m.insert("sheet".into(), json!(si));
    }
    m.insert("r".into(), json!(r));
    m.insert("c".into(), json!(c));
    let empty = Cell::default();
    let cell = cell.unwrap_or(&empty);
    if cell.spill_from.is_some() {
        m.insert("spill".into(), json!(true));
    } else if !cell.input.is_empty() {
        m.insert("i".into(), json!(cell.input));
    }
    m.insert("v".into(), cell.value.to_json());
    let f = numfmt::format(&cell.value, styles.num_fmt(cell.style));
    m.insert("d".into(), json!(f.text));
    if let Some(color) = f.color {
        m.insert("dColor".into(), json!(color));
    }
    if cell.style != 0 {
        m.insert("s".into(), json!(cell.style));
    }
    m.insert("k".into(), json!(cell.value.kind()));
    if let Some((at, ch)) = f.fill {
        m.insert("dFill".into(), json!([at, ch.to_string()]));
    }
    if let Some(runs) = cell.rich.as_ref().filter(|_| cell.formula.is_none()) {
        m.insert("rich".into(), json!(**runs));
    }
    if let crate::value::Value::Str(s) = &cell.value {
        if let Some(img) = crate::value::image_parts(s) {
            // IMAGE(): the page draws the picture; the value reads as its alternative text.
            m.insert("v".into(), json!(img.alt));
            m.insert("k".into(), json!("img"));
            m.insert("img".into(), json!({ "src": img.src, "alt": img.alt, "sizing": img.sizing, "h": img.height, "w": img.width }));
            if cell.formula.is_none() {
                // A picture put in the cell: there is nothing typed to show.
                m.remove("i");
                m.insert("d".into(), json!(img.alt));
                m["img"]["cell"] = json!(true);
            }
        }
    }
    if let Some(n) = &cell.note {
        m.insert("note".into(), json!({ "author": n.author, "text": n.text }));
    }
    if let Some(l) = &cell.link {
        m.insert("link".into(), json!(l));
    }
    if let Some(cf) = cf {
        match cf.styles.as_slice() {
            [] => {}
            [one] => {
                m.insert("cf".into(), json!(one));
            }
            all => {
                m.insert("cf".into(), json!(all));
            }
        }
        if let Some(fill) = &cf.fill {
            m.insert("cfFill".into(), json!(fill));
        }
        if let Some(b) = &cf.bar {
            m.insert("bar".into(), json!(b));
        }
        if let Some(i) = &cf.icon {
            m.insert("icon".into(), json!(i));
        }
        if cf.hide {
            m.insert("cfHide".into(), json!(true));
        }
    }
    Json::Object(m)
}

pub(crate) fn chart_json(book: &[Arc<Sheet>], sheet: &Sheet, styles: &Styles, ch: &Chart) -> Json {
    let mut v = serde_json::to_value(ch).unwrap_or(Json::Null);
    let series = crate::io::xlsx::chart_series(book, sheet, ch, styles);
    if let Json::Object(m) = &mut v {
        let series = crate::chartx::decorate(book, sheet, styles, ch, series, m);
        let cats: Vec<String> = series.first().map(|s| s.cats.clone()).unwrap_or_default();
        m.insert("categories".into(), json!(cats));
        m.insert(
            "series".into(),
            Json::Array(
                series
                    .iter()
                    .map(|s| json!({ "name": s.name, "values": s.vals.iter().map(|x| x.map(num_json).unwrap_or(Json::Null)).collect::<Vec<_>>() }))
                    .collect(),
            ),
        );
    }
    v
}

fn index_map<T: Copy + serde::Serialize>(m: &BTreeMap<u32, T>) -> Json {
    Json::Object(m.iter().map(|(k, v)| (k.to_string(), json!(v))).collect())
}

/// Runs of the same look: [first, last, style].
fn runs_json(m: &BTreeMap<u32, u32>) -> Json {
    let mut out: Vec<[u32; 3]> = Vec::new();
    for (k, s) in m {
        match out.last_mut() {
            Some(l) if l[1] + 1 == *k && l[2] == *s => l[1] = *k,
            _ => out.push([*k, *k, *s]),
        }
    }
    json!(out)
}
/// The sheet without its cells (everything the page redraws from on structure changes).
pub fn sheet_meta(book: &[Arc<Sheet>], sheet: &Sheet, styles: &Styles) -> Map<String, Json> {
    let (rows, cols) = sheet.extent();
    let mut m = Map::new();
    m.insert("name".into(), json!(sheet.name));
    m.insert("color".into(), json!(sheet.color));
    m.insert("hidden".into(), json!(sheet.hidden));
    m.insert("rows".into(), json!(rows));
    m.insert("cols".into(), json!(cols));
    m.insert("colWidths".into(), index_map(&sheet.col_widths));
    m.insert("rowHeights".into(), index_map(&sheet.row_heights));
    if !sheet.col_styles.is_empty() {
        m.insert("colStyles".into(), runs_json(&sheet.col_styles));
    }
    if !sheet.row_styles.is_empty() {
        m.insert("rowStyles".into(), runs_json(&sheet.row_styles));
    }
    m.insert("defaultColWidth".into(), num_json(sheet.default_col_width));
    m.insert("defaultRowHeight".into(), num_json(sheet.default_row_height));
    m.insert("hiddenRows".into(), json!(sheet.hidden_rows));
    m.insert("hiddenCols".into(), json!(sheet.hidden_cols));
    m.insert("merges".into(), json!(sheet.merges));
    m.insert("freeze".into(), json!({ "rows": sheet.freeze.0, "cols": sheet.freeze.1 }));
    m.insert("filter".into(), serde_json::to_value(&sheet.filter).unwrap_or(Json::Null));
    m.insert("filteredRows".into(), json!(sheet.filtered_rows));
    m.insert("conditional".into(), serde_json::to_value(&sheet.conditional).unwrap_or(Json::Null));
    m.insert("validation".into(), serde_json::to_value(&sheet.validation).unwrap_or(Json::Null));
    m.insert("charts".into(), Json::Array(sheet.charts.iter().map(|c| chart_json(book, sheet, styles, c)).collect()));
    m.insert("images".into(), serde_json::to_value(&sheet.images).unwrap_or(Json::Null));
    if !sheet.shapes.is_empty() {
        m.insert("shapes".into(), serde_json::to_value(&sheet.shapes).unwrap_or(Json::Null));
    }
    m.insert("gridlines".into(), json!(sheet.gridlines));
    m.insert("zoom".into(), num_json(sheet.zoom));
    let levels = |l: &BTreeMap<u32, u8>| Json::Object(l.iter().map(|(k, v)| (k.to_string(), json!(v))).collect());
    m.insert("rowLevels".into(), levels(&sheet.row_levels));
    m.insert("colLevels".into(), levels(&sheet.col_levels));
    m.insert("collapsedRows".into(), json!(sheet.collapsed_rows));
    m.insert("collapsedCols".into(), json!(sheet.collapsed_cols));
    m.insert("summaryBelow".into(), json!(sheet.summary_below));
    m.insert("summaryRight".into(), json!(sheet.summary_right));
    m.insert("sparklines".into(), serde_json::to_value(&sheet.sparklines).unwrap_or(Json::Null));
    m.insert("pivots".into(), serde_json::to_value(&sheet.pivots).unwrap_or(Json::Null));
    m.insert("scenarios".into(), serde_json::to_value(&sheet.scenarios).unwrap_or(Json::Null));
    m.insert("dataTables".into(), serde_json::to_value(&sheet.data_tables).unwrap_or(Json::Null));
    m.insert("protection".into(), serde_json::to_value(&sheet.protection).unwrap_or(Json::Null));
    sheet.misc.write_meta(&mut m);
    m.insert("page".into(), serde_json::to_value(&sheet.page).unwrap_or(Json::Null));
    m.insert("showFormulas".into(), json!(sheet.show_formulas));
    m.insert("ignoredErrors".into(), serde_json::to_value(&sheet.ignored_errors).unwrap_or(Json::Null));
    if let Some(sv) = &sheet.solver {
        m.insert("solver".into(), serde_json::to_value(sv).unwrap_or(Json::Null));
    }
    m.insert("tables".into(), crate::calcx::tables_json(book, sheet));
    m.insert("slicers".into(), serde_json::to_value(&sheet.slicers).unwrap_or(Json::Null));
    m
}

/// Sparkline points: for each group, for each sparkline, the numbers it draws (null = gap), or `{ v, x }` with
/// the dates they stand at when the group has a date axis.
pub fn spark_values(doc: &Doc, si: usize) -> Json {
    let sheet = &doc.sheets[si];
    Json::Array(
        sheet
            .sparklines
            .iter()
            .map(|g| {
                // Hidden rows and columns are left out unless the group asks for them.
                let all = g.extra.get("hiddenData").and_then(Json::as_bool).unwrap_or(false);
                let numbers = |data: &str, shown: Option<&(usize, crate::addr::Rect)>| match crate::pivot::resolve(doc, si, data) {
                    Some((s, r)) if r.area() <= 10_000 => {
                        let src = &doc.sheets[s];
                        let mut v = Vec::new();
                        for rr in r.r1..=r.r2 {
                            for cc in r.c1..=r.c2 {
                                let (hs, hr, hc) = shown.map_or((s, rr, cc), |(hs, h)| (*hs, h.r1 + rr - r.r1, h.c1 + cc - r.c1));
                                if !all && (doc.sheets[hs].hidden_rows.contains(&hr) || doc.sheets[hs].hidden_cols.contains(&hc)) {
                                    continue;
                                }
                                v.push(match src.value(rr, cc) {
                                    crate::value::Value::Num(n) => num_json(*n),
                                    _ => Json::Null,
                                });
                            }
                        }
                        Json::Array(v)
                    }
                    _ => json!([]),
                };
                let dates = g.extra.get("dateAxis").and_then(Json::as_str).filter(|d| !d.is_empty());
                Json::Array(
                    g.items
                        .iter()
                        .map(|it| match dates {
                            // The dates of points that are hidden go with them.
                            Some(d) => json!({ "v": numbers(&it.data, None), "x": numbers(d, crate::pivot::resolve(doc, si, &it.data).as_ref()) }),
                            None => numbers(&it.data, None),
                        })
                        .collect(),
                )
            })
            .collect(),
    )
}

/// Data-table result cells show `=TABLE(...)` as their input.
fn table_input(sheet: &Sheet, r: u32, c: u32, j: &mut Json) {
    if let Some(t) = sheet.table_at(r, c) {
        if let Json::Object(m) = j {
            m.insert("i".into(), json!(crate::whatif::table_text(t)));
            m.insert("table".into(), json!(true));
        }
    }
}

/// Cells of a sheet as JSON (with conditional-format results; blank cells a rule paints are included).
pub fn sheet_cells(sheet: &Sheet, styles: &Styles, cf: &HashMap<(u32, u32), CfOut>, with_sheet: Option<usize>) -> Vec<Json> {
    some_cells(sheet, styles, cf, with_sheet, sheet.cells.iter())
}

/// These cells, and the blank ones a conditional format paints.
fn some_cells<'a>(
    sheet: &Sheet,
    styles: &Styles,
    cf: &HashMap<(u32, u32), CfOut>,
    with_sheet: Option<usize>,
    cells: impl Iterator<Item = (&'a (u32, u32), &'a Cell)>,
) -> Vec<Json> {
    let tables = !sheet.data_tables.is_empty();
    let mut out: Vec<Json> = cells
        .map(|(&(r, c), cell)| {
            let mut j = cell_json(styles, with_sheet, r, c, Some(cell), cf.get(&(r, c)));
            if tables {
                table_input(sheet, r, c, &mut j);
            }
            j
        })
        .collect();
    let mut extra: Vec<&(u32, u32)> = cf.keys().filter(|k| !sheet.cells.contains_key(k)).collect();
    extra.sort();
    for &(r, c) in extra {
        out.push(cell_json(styles, with_sheet, r, c, None, cf.get(&(r, c))));
    }
    out
}

pub fn sheet_json(wb: &Workbook, doc: &Doc, si: usize) -> Json {
    let sheet = &doc.sheets[si];
    let cf = cf::compute(doc, &wb.styles, si, wb.now());
    let mut m = sheet_meta(&doc.sheets, sheet, &wb.styles);
    m.insert("sparkValues".into(), spark_values(doc, si));
    m.insert("slicers".into(), crate::tables::slicers_json(doc, &wb.styles, si));
    let cells = if crate::packed::wanted() {
        let tables = !sheet.data_tables.is_empty();
        let (text, rest) = crate::packed::pack(sheet, &wb.styles, |r, c| cf.contains_key(&(r, c)) || (tables && sheet.table_at(r, c).is_some()));
        m.insert("packed".into(), Json::String(text));
        some_cells(sheet, &wb.styles, &cf, None, rest.into_iter().filter_map(|k| sheet.cells.get_key_value(&k)))
    } else {
        sheet_cells(sheet, &wb.styles, &cf, None)
    };
    m.insert("cells".into(), Json::Array(cells));
    Json::Object(m)
}

pub fn names_json(doc: &Doc) -> Json {
    let one = |n: &DefName| {
        let mut j = json!({ "name": n.name, "ref": n.refers });
        if let Some(s) = &n.scope {
            j["scope"] = json!(s);
        }
        if !n.comment.is_empty() {
            j["comment"] = json!(n.comment);
        }
        j
    };
    Json::Array(doc.names.iter().map(one).collect())
}

/// A defined name from its JSON.
pub fn name_from(j: &Json) -> Option<DefName> {
    let text = |k: &str| j.get(k).and_then(Json::as_str);
    let mut n = DefName::new(text("name")?, text("ref")?).scoped(text("scope").map(String::from));
    n.comment = text("comment").unwrap_or_default().to_string();
    Some(n)
}

fn history(wb: &Workbook, m: &mut Map<String, Json>) {
    m.insert("canUndo".into(), json!(!wb.undo.is_empty()));
    m.insert("canRedo".into(), json!(!wb.redo.is_empty()));
    let outside = crate::eval::extra::wants();
    if !outside.is_empty() {
        m.insert("outside".into(), Json::Array(outside.into_iter().map(|(k, q)| json!([k, q])).collect()));
    }
    if wb.stale {
        m.insert("stale".into(), json!(true));
    }
    m.insert("undoLabel".into(), json!(wb.undo.last().map(|u| u.0.clone())));
    m.insert("redoLabel".into(), json!(wb.redo.last().map(|u| u.0.clone())));
}

pub fn book(wb: &Workbook) -> Json {
    let mut m = Map::new();
    m.insert("id".into(), json!(wb.id));
    m.insert("sheets".into(), Json::Array((0..wb.doc.sheets.len()).map(|i| sheet_json(wb, &wb.doc, i)).collect()));
    m.insert("active".into(), json!(wb.doc.active));
    m.insert("styles".into(), Json::Array(wb.styles.list.iter().map(|s| s.to_json()).collect()));
    m.insert("names".into(), names_json(&wb.doc));
    m.insert("props".into(), json!({ "title": wb.doc.props.title, "author": wb.doc.props.author }));
    m.insert("protection".into(), serde_json::to_value(&wb.doc.protection).unwrap_or(Json::Null));
    history(wb, &mut m);
    Json::Object(m)
}

/// The change from `before` to the current state.
pub fn delta(wb: &Workbook, before: &Doc, styles_before: usize, count: Option<usize>, force_sheets: bool) -> Json {
    let after = &wb.doc;
    let mut m = Map::new();
    let mut cells = Vec::new();
    let mut cleared = Vec::new();
    let same_shape = before.sheets.len() == after.sheets.len() && before.sheets.iter().zip(&after.sheets).all(|(a, b)| a.name == b.name);
    let mut structure = force_sheets || !same_shape;
    let mut charts = Vec::new();
    let mut objects = Vec::new();
    let mut sparks = Vec::new();
    if !structure {
        for (si, (a, b)) in before.sheets.iter().zip(&after.sheets).enumerate() {
            if Arc::ptr_eq(a, b) {
                // Charts of another sheet's cells follow them.
                if a.charts.iter().any(crate::chartx::looks_away) {
                    let all = |doc: &Doc| Json::Array(doc.sheets[si].charts.iter().map(|c| chart_json(&doc.sheets, &doc.sheets[si], &wb.styles, c)).collect());
                    let now = all(after);
                    if all(before) != now {
                        charts.push((si, Some(now)));
                    }
                }
                continue;
            }
            // The used extent is not structure (it goes out in `extents`), and neither are
            // chart results recomputed from changed cells (they go out in `charts`).
            let (mut ma, mut mb) = (sheet_meta(&before.sheets, a, &wb.styles), sheet_meta(&after.sheets, b, &wb.styles));
            for k in ["rows", "cols"] {
                ma.remove(k);
                mb.remove(k);
            }
            let (ca, cb) = (ma.remove("charts"), mb.remove("charts"));
            // Pictures and shapes go out by themselves.
            for k in ["images", "shapes"] {
                let (oa, ob) = (ma.remove(k), mb.remove(k));
                if oa != ob {
                    objects.push(json!({ "sheet": si, k: ob.unwrap_or_else(|| json!([])) }));
                }
            }
            if ma != mb || a.charts != b.charts {
                structure = true;
                break;
            }
            if ca != cb {
                charts.push((si, cb));
            }
        }
    }
    if !structure {
        // Sparkline points follow the cells they read, on any sheet.
        for si in 0..after.sheets.len() {
            if after.sheets[si].sparklines.is_empty() {
                continue;
            }
            let (va, vb) = (spark_values(before, si), spark_values(after, si));
            if va != vb {
                sparks.push(json!({ "sheet": si, "values": vb }));
            }
        }
        if !sparks.is_empty() {
            m.insert("sparkValues".into(), Json::Array(sparks));
        }
    }
    if !structure && !objects.is_empty() {
        m.insert("objects".into(), Json::Array(objects));
    }
    if !structure && !charts.is_empty() {
        m.insert("charts".into(), Json::Array(charts.into_iter().map(|(si, c)| json!({ "sheet": si, "charts": c })).collect()));
    }
    if structure {
        m.insert("sheets".into(), Json::Array((0..after.sheets.len()).map(|i| sheet_json(wb, after, i)).collect()));
    } else {
        let now = wb.now();
        for si in 0..after.sheets.len() {
            let (a, b) = (&before.sheets[si], &after.sheets[si]);
            if Arc::ptr_eq(a, b) {
                continue;
            }
            let has_cf = !a.conditional.is_empty() || !b.conditional.is_empty();
            let (cfa, cfb) = if has_cf { (cf::compute(before, &wb.styles, si, now), cf::compute(after, &wb.styles, si, now)) } else { (HashMap::new(), HashMap::new()) };
            // Every key in either sheet or either cf map.
            let mut keys: Vec<(u32, u32)> = Vec::new();
            for k in a.cells.keys().chain(b.cells.keys()).chain(cfa.keys()).chain(cfb.keys()) {
                keys.push(*k);
            }
            keys.sort_unstable();
            keys.dedup();
            for (r, c) in keys {
                let (ca, cb) = (a.cells.get(&(r, c)), b.cells.get(&(r, c)));
                let (fa, fb) = (cfa.get(&(r, c)), cfb.get(&(r, c)));
                if ca == cb && fa == fb {
                    continue;
                }
                if cb.is_none() && fb.is_none() {
                    cleared.push(json!({ "sheet": si, "r": r, "c": c }));
                } else {
                    let mut j = cell_json(&wb.styles, Some(si), r, c, cb, fb);
                    if !b.data_tables.is_empty() {
                        table_input(b, r, c, &mut j);
                    }
                    cells.push(j);
                }
            }
        }
    }
    m.insert("cells".into(), Json::Array(cells));
    m.insert(
        "extents".into(),
        Json::Array(
            after
                .sheets
                .iter()
                .map(|s| {
                    let (r, c) = s.extent();
                    json!({ "rows": r, "cols": c })
                })
                .collect(),
        ),
    );
    m.insert("cleared".into(), Json::Array(cleared));
    if wb.styles.list.len() != styles_before {
        m.insert("styles".into(), Json::Array(wb.styles.list.iter().map(|s| s.to_json()).collect()));
    }
    if before.names != after.names {
        m.insert("names".into(), names_json(after));
    }
    if before.active != after.active || structure {
        m.insert("active".into(), json!(after.active));
    }
    if before.protection != after.protection {
        m.insert("protection".into(), serde_json::to_value(&after.protection).unwrap_or(Json::Null));
    }
    if before.props != after.props {
        m.insert("props".into(), json!({ "title": after.props.title, "author": after.props.author }));
    }
    history(wb, &mut m);
    if let Some(n) = count {
        m.insert("count".into(), json!(n));
    }
    Json::Object(m)
}

// ───────────────────────── lossless json file

pub fn save(wb: &Workbook) -> Vec<u8> {
    // A file has its cells whole, also when the answer to the page goes packed.
    let mut b = crate::packed::answering(false, || book(wb));
    if let Json::Object(m) = &mut b {
        m.insert("format".into(), json!("sheetcore"));
        m.insert("version".into(), json!(1));
        m.remove("id");
    }
    serde_json::to_vec(&b).unwrap_or_default()
}

fn get_u32(v: &Json, k: &str) -> Option<u32> {
    v.get(k).and_then(|x| x.as_f64()).map(|x| x.max(0.0) as u32)
}

/// A sheet from its JSON, without its cells.
pub(crate) fn sheet_fields(sj: &Json) -> Sheet {
    let name = sj.get("name").and_then(|x| x.as_str()).unwrap_or("Sheet1");
    let mut sh = Sheet::new(name);
    sh.color = sj.get("color").and_then(|x| x.as_str()).map(String::from);
    sh.hidden = sj.get("hidden").and_then(|x| x.as_bool()).unwrap_or(false);
    let idx = |k: &str| -> BTreeMap<u32, f64> {
        sj.get(k).and_then(|x| x.as_object()).map(|o| o.iter().filter_map(|(k, v)| Some((k.parse().ok()?, v.as_f64()?))).collect()).unwrap_or_default()
    };
    sh.col_widths = idx("colWidths");
    sh.row_heights = idx("rowHeights");
    sh.default_col_width = sj.get("defaultColWidth").and_then(|x| x.as_f64()).unwrap_or(sh.default_col_width);
    sh.default_row_height = sj.get("defaultRowHeight").and_then(|x| x.as_f64()).unwrap_or(sh.default_row_height);
    let set = |k: &str| sj.get(k).and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_f64()).map(|x| x as u32).collect()).unwrap_or_default();
    sh.hidden_rows = set("hiddenRows");
    sh.hidden_cols = set("hiddenCols");
    sh.merges = sj.get("merges").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(rect_from_json).collect()).unwrap_or_default();
    if let Some(f) = sj.get("freeze") {
        sh.freeze = (get_u32(f, "rows").unwrap_or(0), get_u32(f, "cols").unwrap_or(0));
    }
    sh.filter = sj.get("filter").and_then(|f| serde_json::from_value::<Filter>(f.clone()).ok());
    sh.conditional = sj.get("conditional").and_then(|x| serde_json::from_value::<Vec<Rule>>(x.clone()).ok()).unwrap_or_default();
    sh.validation = sj.get("validation").and_then(|x| serde_json::from_value::<Vec<Validation>>(x.clone()).ok()).unwrap_or_default();
    sh.charts = sj.get("charts").and_then(|x| serde_json::from_value::<Vec<Chart>>(x.clone()).ok()).unwrap_or_default();
    for ch in &mut sh.charts {
        crate::chartx::strip_computed(ch);
    }
    sh.images = sj.get("images").and_then(|x| serde_json::from_value::<Vec<Image>>(x.clone()).ok()).unwrap_or_default();
    sh.shapes = sj.get("shapes").and_then(|x| serde_json::from_value(x.clone()).ok()).unwrap_or_default();
    let levels = |k: &str| -> BTreeMap<u32, u8> {
        sj.get(k).and_then(|x| x.as_object()).map(|o| o.iter().filter_map(|(k, v)| Some((k.parse().ok()?, v.as_u64()?.min(7) as u8))).filter(|(_, v)| *v > 0).collect()).unwrap_or_default()
    };
    sh.row_levels = levels("rowLevels");
    sh.col_levels = levels("colLevels");
    sh.collapsed_rows = set("collapsedRows");
    sh.collapsed_cols = set("collapsedCols");
    sh.summary_below = sj.get("summaryBelow").and_then(|x| x.as_bool()).unwrap_or(true);
    sh.summary_right = sj.get("summaryRight").and_then(|x| x.as_bool()).unwrap_or(true);
    fn list<T: serde::de::DeserializeOwned>(sj: &Json, k: &str) -> Vec<T> {
        sj.get(k).and_then(|x| serde_json::from_value::<Vec<T>>(x.clone()).ok()).unwrap_or_default()
    }
    sh.sparklines = list(sj, "sparklines");
    sh.pivots = list(sj, "pivots");
    sh.scenarios = list(sj, "scenarios");
    sh.data_tables = list(sj, "dataTables");
    sh.tables = list(sj, "tables");
    for t in &mut sh.tables {
        t.extra.remove("look");
    }
    sh.slicers = list(sj, "slicers");
    for s in &mut sh.slicers {
        s.extra.remove("items");
    }
    sh.protection = sj.get("protection").and_then(|p| serde_json::from_value(p.clone()).ok());
    sh.misc = crate::misc::SheetMisc::from_sheet_json(sj);
    sh.page = sj.get("page").and_then(|p| serde_json::from_value(p.clone()).ok()).unwrap_or_default();
    sh.show_formulas = sj.get("showFormulas").and_then(|x| x.as_bool()).unwrap_or(false);
    sh.ignored_errors = sj.get("ignoredErrors").and_then(|x| serde_json::from_value(x.clone()).ok()).unwrap_or_default();
    sh.solver = sj.get("solver").and_then(|x| serde_json::from_value(x.clone()).ok());
    sh.gridlines = sj.get("gridlines").and_then(|x| x.as_bool()).unwrap_or(true);
    sh.zoom = sj.get("zoom").and_then(|x| x.as_f64()).unwrap_or(1.0);
    sh
}

/// Reads the json form (a `Book`): inputs, styles and every sheet setting; values are recalculated.
pub fn load(bytes: &[u8], lang: &str) -> Result<Workbook, String> {
    let v: Json = serde_json::from_slice(bytes).map_err(|e| format!("bad json: {e}"))?;
    let mut styles = Styles::default();
    let mut map: Vec<u32> = Vec::new();
    for s in v.get("styles").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
        let st: Style = serde_json::from_value(s).unwrap_or_default();
        map.push(styles.add(st));
    }
    let style_of = |i: u32| -> u32 { map.get(i as usize).copied().unwrap_or(0) };
    let mut sheets = Vec::new();
    let mut inputs: Vec<(usize, u32, u32, String)> = Vec::new();
    for (si, sj) in v.get("sheets").and_then(|x| x.as_array()).cloned().unwrap_or_default().iter().enumerate() {
        let mut sh = sheet_fields(sj);
        let runs = |k: &str, limit: u32| -> BTreeMap<u32, u32> {
            let list: Vec<[u32; 3]> = sj.get(k).and_then(|x| serde_json::from_value(x.clone()).ok()).unwrap_or_default();
            list.iter().flat_map(|x| (x[0]..=x[1].min(limit - 1)).map(|i| (i, style_of(x[2])))).collect()
        };
        sh.col_styles = runs("colStyles", crate::addr::MAX_COLS);
        sh.row_styles = runs("rowStyles", crate::addr::MAX_ROWS);
        for c in sj.get("cells").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
            if c.get("spill").and_then(|x| x.as_bool()).unwrap_or(false) {
                continue;
            }
            let (Some(r), Some(col)) = (get_u32(&c, "r"), get_u32(&c, "c")) else { continue };
            let cell = sh.cell_mut(r, col);
            cell.style = style_of(get_u32(&c, "s").unwrap_or(0));
            cell.note = c.get("note").and_then(|n| serde_json::from_value::<Note>(n.clone()).ok());
            cell.link = c.get("link").and_then(|x| x.as_str()).map(String::from);
            cell.rich = c.get("rich").and_then(|x| serde_json::from_value(x.clone()).ok()).map(Arc::new);
            let table_cell = c.get("table").and_then(|x| x.as_bool()).unwrap_or(false);
            if let Some(i) = c.get("i").and_then(|x| x.as_str()).filter(|_| !table_cell) {
                inputs.push((si, r, col, i.to_string()));
            } else if let Some(p) = c.get("img").filter(|p| p.get("cell").is_some()) {
                let (t, n) = (|k: &str| p.get(k).and_then(|x| x.as_str()).unwrap_or(""), |k: &str| p.get(k).and_then(|x| x.as_f64()));
                inputs.push((si, r, col, crate::value::image_value(t("src"), t("alt"), n("sizing").unwrap_or(0.0) as u8, n("h"), n("w"))));
            }
            sh.tidy(r, col);
        }
        sheets.push(Arc::new(sh));
    }
    if sheets.is_empty() {
        return Err("no sheets".into());
    }
    let names = v
        .get("names")
        .and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(name_from).collect())
        .unwrap_or_default();
    let props: Props = v.get("props").and_then(|p| serde_json::from_value(p.clone()).ok()).unwrap_or_default();
    let active = v.get("active").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
    let protection = v.get("protection").and_then(|p| serde_json::from_value(p.clone()).ok());
    let doc = Doc { active: active.min(sheets.len() - 1), sheets, names, props, protection };
    let mut wb = Workbook::from_doc(doc, styles, lang);
    for sh in &wb.doc.sheets.clone() {
        for r in &sh.conditional {
            crate::ops::register_rule_style(&mut wb.styles, r);
        }
    }
    for (si, r, c, input) in inputs {
        wb.load_input(si, r, c, &input);
    }
    wb.recalc_all();
    Ok(wb)
}
