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
pub(crate) mod ods_maps;
pub(crate) mod ods_rules;
mod ods_changes;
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
