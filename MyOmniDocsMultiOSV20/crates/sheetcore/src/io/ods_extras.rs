//! Sheet features OpenDocument has no elements for (sparklines, slicers, form controls, threaded comments,
//! linked pictures, import queries, data tables, the Solver model, view settings): they ride along as JSON
//! in our own attribute of the table, so our files keep everything. Other programs skip the attribute;
//! threaded comments are also written as ordinary annotations for them.

use super::ods::OMNI_NS;
use crate::pagesetup::HeaderFooter;
use crate::model::{Note, Sheet};
use crate::util::Node;
use crate::Workbook;
use serde_json::{json, Map, Value as Json};
use std::sync::Arc;

const THREAD_AUTHOR: &str = "tc=";

/// A copy with an annotation on every cell that has a threaded comment (None: there are none).
pub(crate) fn with_thread_notes(wb: &Workbook) -> Option<Vec<Arc<Sheet>>> {
    if wb.doc.sheets.iter().all(|s| s.misc.threads.is_empty()) {
        return None;
    }
    let mut sheets = wb.doc.sheets.clone();
    for s in &mut sheets {
        if s.misc.threads.is_empty() {
            continue;
        }
        let s = Arc::make_mut(s);
        for t in s.misc.threads.clone() {
            let cell = s.cell_mut(t.r, t.c);
            if cell.note.is_none() {
                let mut text = if t.author.is_empty() { t.text.clone() } else { format!("{}: {}", t.author, t.text) };
                for r in &t.replies {
                    text.push_str(&format!("\n{}: {}", r.author, r.text));
                }
                cell.note = Some(Note { author: format!("{THREAD_AUTHOR}{}", t.id), text });
            }
        }
    }
    Some(sheets)
}

/// The texts of the headers and footers.
fn texts(h: &HeaderFooter) -> [&String; 6] {
    [&h.odd_header, &h.odd_footer, &h.even_header, &h.even_footer, &h.first_header, &h.first_footer]
}

/// The attribute's JSON (None when the sheet has nothing of the kind).
pub(crate) fn extras_json(s: &Sheet) -> Option<String> {
    let mut m = Map::new();
    let mut put = |k: &str, v: Json| {
        if !matches!(&v, Json::Null) && v.as_array().is_none_or(|a| !a.is_empty()) {
            m.insert(k.into(), v);
        }
    };
    let to = |v: Result<Json, serde_json::Error>| v.unwrap_or(Json::Null);
    put("sparklines", to(serde_json::to_value(&s.sparklines)));
    put("conditional", to(serde_json::to_value(&s.conditional)));
    put("validation", to(serde_json::to_value(&s.validation)));
    put("dataTables", to(serde_json::to_value(&s.data_tables)));
    put("slicers", to(serde_json::to_value(&s.slicers)));
    put("ignoredErrors", to(serde_json::to_value(&s.ignored_errors)));
    put("solver", to(serde_json::to_value(&s.solver)));
    put("controls", to(serde_json::to_value(&s.misc.controls)));
    put("threads", to(serde_json::to_value(&s.misc.threads)));
    put("cameras", to(serde_json::to_value(&s.misc.cameras)));
    put("queries", to(serde_json::to_value(&s.misc.queries)));
    put("phonetic", to(serde_json::to_value(&s.misc.phonetic)));
    if let Some(b) = s.misc.book.as_ref().filter(|b| !b.is_empty()) {
        put("bookMisc", to(serde_json::to_value(b)));
    }
    let mut view = s.misc.view.clone().closed();
    let hf = &s.page.header_footer;
    if texts(hf).iter().any(|t| crate::hfpics::plain(t) != crate::hfpics::plain_all(t)) {
        view.header_text = Some(Box::new(hf.clone()));
    }
    if !view.is_default() {
        put("view", to(serde_json::to_value(view)));
    }
    if s.show_formulas {
        put("showFormulas", json!(true));
    }
    if !s.gridlines {
        put("gridlines", json!(false));
    }
    if s.zoom != 1.0 {
        put("zoom", json!(s.zoom));
    }
    if s.default_col_width != crate::model::DEFAULT_COL_WIDTH {
        put("defaultColWidth", json!(s.default_col_width));
    }
    if s.default_row_height != crate::model::DEFAULT_ROW_HEIGHT {
        put("defaultRowHeight", json!(s.default_row_height));
    }
    // Fields only a slicer filters, by pivot table.
    let by_slicer: Map<String, Json> = s.pivots.iter().filter_map(|p| Some((p.id.clone(), p.extra.get("slicerFields")?.clone()))).collect();
    if !by_slicer.is_empty() {
        put("slicerFields", Json::Object(by_slicer));
    }
    (!m.is_empty()).then(|| Json::Object(m).to_string())
}

/// Reads the attribute back into the sheet.
pub(crate) fn read_extras(t: Node, s: &mut Sheet) {
    let Some(text) = t.attribute((OMNI_NS, "extra")) else { return };
    let Ok(j) = serde_json::from_str::<Json>(text) else { return };
    fn list<T: serde::de::DeserializeOwned>(j: &Json, k: &str) -> Vec<T> {
        j.get(k).and_then(|x| serde_json::from_value(x.clone()).ok()).unwrap_or_default()
    }
    if j.get("sparklines").is_some() {
        s.sparklines = list(&j, "sparklines");
    }
    s.slicers = list(&j, "slicers");
    // Ours says more than the elements of the format.
    if j.get("conditional").is_some() {
        s.conditional = list(&j, "conditional");
    }
    if j.get("validation").is_some() {
        s.validation = list(&j, "validation");
    }
    s.ignored_errors = list(&j, "ignoredErrors");
    s.solver = j.get("solver").and_then(|x| serde_json::from_value(x.clone()).ok());
    s.misc = crate::misc::SheetMisc::from_sheet_json(&j);
    // The looks and pictures of the headers come back while their text is the one that was saved.
    if let Some(own) = s.misc.view.header_text.take() {
        let same = |a: &HeaderFooter, b: &HeaderFooter| texts(a).iter().zip(texts(b)).all(|(x, y)| crate::hfpics::plain(x) == crate::hfpics::plain(y));
        if same(&own, &s.page.header_footer) {
            s.page.header_footer = *own;
        }
    }
    s.show_formulas = j.get("showFormulas").and_then(Json::as_bool).unwrap_or(false);
    s.gridlines = j.get("gridlines").and_then(Json::as_bool).unwrap_or(s.gridlines);
    s.zoom = j.get("zoom").and_then(Json::as_f64).unwrap_or(s.zoom);
    s.default_col_width = j.get("defaultColWidth").and_then(Json::as_f64).unwrap_or(s.default_col_width);
    s.default_row_height = j.get("defaultRowHeight").and_then(Json::as_f64).unwrap_or(s.default_row_height);
    // The annotations that stood in for threaded comments.
    for th in s.misc.threads.clone() {
        if s.get(th.r, th.c).and_then(|c| c.note.as_ref()).is_some_and(|n| n.author.starts_with(THREAD_AUTHOR)) {
            s.cell_mut(th.r, th.c).note = None;
            s.tidy(th.r, th.c);
        }
    }
    // Data-table results are computed: their cells hold no input of their own.
    s.data_tables = list(&j, "dataTables");
    for d in s.data_tables.clone() {
        let Some(r) = d.results() else { continue };
        for row in r.r1..=r.r2 {
            for col in r.c1..=r.c2 {
                if s.get(row, col).is_some() {
                    let cell = s.cell_mut(row, col);
                    cell.input.clear();
                    cell.formula = None;
                }
            }
        }
    }
}

/// Moves the slicer-only fields back onto the pivot tables (they are read after the sheets).
pub(crate) fn pivot_extras(root: Node, sheets: &mut [Sheet]) {
    for t in root.descendants().filter(|n| n.is_element() && n.tag_name().name() == "table") {
        let Some(j) = t.attribute((OMNI_NS, "extra")).and_then(|x| serde_json::from_str::<Json>(x).ok()) else { continue };
        let Some(map) = j.get("slicerFields").and_then(Json::as_object) else { continue };
        for (id, fields) in map {
            for s in sheets.iter_mut() {
                for p in s.pivots.iter_mut().filter(|p| &p.id == id) {
                    p.extra.insert("slicerFields".into(), fields.clone());
                }
            }
        }
    }
}
