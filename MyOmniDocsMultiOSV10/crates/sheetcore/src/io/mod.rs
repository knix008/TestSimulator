//! Files: xlsx, ods, xls, csv / tsv, html, json.

pub mod csv;
pub mod html;
pub mod ods;
mod ods_charts;
mod ods_features;
mod ods_tables;
#[cfg(not(target_arch = "wasm32"))]
pub mod xls;
pub mod xls_lite;
pub mod xls_write;
pub mod xls_draw;
pub mod xls_read;
pub mod xlsx;

use crate::dates;
use crate::model::{Doc, Styles};
use crate::numfmt;
use crate::value::{num_text, Value};

/// A read file: the document and its styles (values may be cached; the caller recalculates).
pub struct Loaded {
    pub doc: Doc,
    pub styles: Styles,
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
