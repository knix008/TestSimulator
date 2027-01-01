//! Files: xlsx, ods, xls, csv / tsv, html, json.

pub mod csv;
pub mod html;
pub mod ods;
mod ods_charts;
mod ods_shapes;
mod ods_extras;
mod ods_features;
mod ods_flat;
mod ods_formula;
mod ods_pivot;
mod pivot_records;
pub(crate) mod ods_maps;
pub(crate) mod ods_rules;
mod ods_changes;
mod journal;
mod ods_spark;
mod ods_tables;
pub mod plain;
pub mod xml_sheet;
#[cfg(not(target_arch = "wasm32"))]
pub mod xls;
mod xls_adjust;
mod xls_cfb;
mod xls_extras;
pub mod xls_macro;
mod xls_props;
mod xls_revisions;
pub mod xls_lite;
pub mod xls_write;
pub mod xls_draw;
pub mod xls_read;
pub mod xlsb;
pub mod xlsx;
#[cfg(test)]
mod calc_tests;
#[cfg(test)]
mod chart_ref_tests;
#[cfg(test)]
pub(crate) mod keeps_tests;
#[cfg(test)]
mod pivot_tests;
#[cfg(test)]
mod object_tests;
#[cfg(test)]
mod xls_tests;

use crate::dates;
use crate::model::{Doc, Styles};
use crate::numfmt;
use crate::value::{num_text, Value};

/// A read file: the document and its styles (values may be cached; the caller recalculates).
pub struct Loaded {
    pub doc: Doc,
    pub styles: Styles,
}

impl Loaded {
    /// The workbook. Files only say that a row is hidden: the rows a filter hides become filtered rows
    /// again, so that clearing the filter shows them.
    pub fn into_workbook(self, lang: &str) -> crate::Workbook {
        let mut wb = crate::Workbook::from_doc(self.doc, self.styles, lang);
        crate::chartx::settle(&mut wb.doc.sheets, &wb.styles);
        wb.refresh_filters();
        for i in 0..wb.doc.sheets.len() {
            let s = &wb.doc.sheets[i];
            if s.filtered_rows.iter().any(|r| s.hidden_rows.contains(r)) {
                let s = wb.doc.sheet_mut(i);
                s.hidden_rows.retain(|r| !s.filtered_rows.contains(r));
            }
        }
        wb
    }
}

/// The text a user would type to get this value with this format (the `i` of a loaded cell).
#[cfg(test)]
mod line_looks {
    //! Looks of whole columns and rows through every format that has them.
    use crate::addr::{MAX_COLS, MAX_ROWS};
    use crate::{ops, Workbook};
    use serde_json::json;

    fn fill(wb: &Workbook, r: u32, c: u32) -> String {
        wb.styles.get(wb.doc.sheets[0].style_of(r, c)).fill.clone().unwrap_or_default()
    }

    #[test]
    fn whole_columns_and_rows_keep_their_looks() {
        let mut wb = Workbook::new("en");
        let paint = |r1: u32, c1: u32, r2: u32, c2: u32, color: &str| json!({ "op": "style", "sheet": 0, "ranges": [{ "r1": r1, "c1": c1, "r2": r2, "c2": c2 }], "patch": { "fill": color } });
        ops::apply(
            &mut wb,
            &[
                json!({ "op": "set", "sheet": 0, "r": 4, "c": 1, "input": "7" }),
                paint(0, 1, MAX_ROWS - 1, 2, "#ff0000"),
                paint(6, 0, 6, MAX_COLS - 1, "#00ff00"),
                // One cell without any look inside the column.
                paint(9, 1, 9, 1, "#0000ff"),
            ],
        )
        .unwrap();
        let sheet = &wb.doc.sheets[0];
        assert!(sheet.cells.len() < 20, "{} cells for two columns", sheet.cells.len());
        let check = |wb: &Workbook, what: &str| {
            for (r, c, want) in [(4, 1, "#ff0000"), (5000, 2, "#ff0000"), (6, 1, "#00ff00"), (6, 100, "#00ff00"), (9, 1, "#0000ff"), (9, 2, "#ff0000"), (9, 3, "")] {
                assert_eq!(fill(wb, r, c), want, "{what}: row {r} column {c}");
            }
        };
        check(&wb, "as made");
        for (name, back) in [
            ("a.xlsx", crate::io::xlsx::read(&crate::io::xlsx::write(&wb).unwrap())),
            ("a.xlsb", crate::io::xlsb::read(&crate::io::xlsb::write(&wb).unwrap())),
            ("a.xls", crate::io::xls_read::read(&crate::io::xls_write::write(&wb).unwrap())),
            ("a.ods", crate::io::ods::read(&crate::io::ods::write(&wb).unwrap())),
            ("a.xml", crate::io::xml_sheet::read(&String::from_utf8(crate::io::xml_sheet::write(&wb)).unwrap())),
        ] {
            let back = back.unwrap().into_workbook("en");
            if name != "a.xls" {
                check(&back, name);
            } else {
                // (Its sheets end at column 256.)
                assert_eq!((fill(&back, 5000, 2).as_str(), fill(&back, 6, 1).as_str(), fill(&back, 9, 1).as_str(), fill(&back, 9, 3).as_str()), ("#ff0000", "#00ff00", "#0000ff", ""), "{name}");
            }
        }
        // They follow inserted lines; a new column looks like the one before it.
        ops::apply(&mut wb, &[json!({ "op": "insertCols", "sheet": 0, "at": 2, "count": 1 }), json!({ "op": "insertRows", "sheet": 0, "at": 0, "count": 1 })]).unwrap();
        assert_eq!((fill(&wb, 50, 2).as_str(), fill(&wb, 50, 3).as_str(), fill(&wb, 50, 4).as_str(), fill(&wb, 7, 30).as_str()), ("#ff0000", "#ff0000", "", "#00ff00"));
        // Taken away again.
        ops::apply(&mut wb, &[json!({ "op": "clear", "sheet": 0, "ranges": [{ "r1": 0, "c1": 0, "r2": MAX_ROWS - 1, "c2": MAX_COLS - 1 }], "what": "formats" })]).unwrap();
        assert_eq!((fill(&wb, 50, 2).as_str(), fill(&wb, 7, 30).as_str()), ("", ""));
    }
}

pub fn input_for_value(v: &Value, num_fmt: &str) -> String {
    match v {
        Value::Empty => String::new(),
        Value::Num(n) => {
            if numfmt::is_date_format(num_fmt) {
                let (y, m, d) = dates::ymd(*n);
                let (h, mi, s, _) = dates::hms(*n);
                let has_date = n.floor() != 0.0;
                let has_time = n.fract() != 0.0;
                match (has_date, has_time) {
                    (true, false) => format!("{y:04}-{m:02}-{d:02}"),
                    (false, _) => {
                        if s != 0 {
                            format!("{h}:{mi:02}:{s:02}")
                        } else {
                            format!("{h}:{mi:02}")
                        }
                    }
                    (true, true) => {
                        if s != 0 {
                            format!("{y:04}-{m:02}-{d:02} {h}:{mi:02}:{s:02}")
                        } else {
                            format!("{y:04}-{m:02}-{d:02} {h}:{mi:02}")
                        }
                    }
                }
            } else if num_fmt.contains('%') && !num_fmt.contains('"') {
                format!("{}%", num_text(n * 100.0))
            } else {
                num_text(*n)
            }
        }
        Value::Str(s) => {
            // Text that would read as a number keeps a leading apostrophe.
            if s.starts_with('=') || matches!(numfmt::parse_input(s, 2000), numfmt::Parsed::Num(..) | numfmt::Parsed::Bool(_) | numfmt::Parsed::Err(_)) {
                format!("'{s}")
            } else {
                s.clone()
            }
        }
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        Value::Err(e) => e.text().into(),
    }
}

/// Reads a BIFF8 workbook with the best reader the target has.
/// An OpenDocument spreadsheet as one XML file.
pub fn read_flat_ods(bytes: &[u8]) -> Result<Loaded, String> {
    ods_flat::read(bytes)
}

pub fn write_flat_ods(wb: &crate::Workbook) -> Result<Vec<u8>, String> {
    ods_flat::write(wb)
}

pub fn read_xls(bytes: &[u8]) -> Result<Loaded, String> {
    // The full reader first; files it cannot read (older BIFF versions, damaged streams) go to the fallback.
    if let Ok(loaded) = xls_read::read(bytes) {
        return Ok(loaded);
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        xls::read(bytes)
    }
    #[cfg(target_arch = "wasm32")]
    {
        xls_lite::read(bytes)
    }
}
